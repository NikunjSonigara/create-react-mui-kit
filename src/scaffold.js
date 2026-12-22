import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import pc from "picocolors";
import { run } from "./utils.js";

const TEMPLATES_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "templates");

// Read a template file shipped with the package. Templates are real, lintable
// source files; callers apply any substitutions (e.g. the pre-commit hook cmd).
export function readTemplate(...segments) {
    return fs.readFileSync(path.join(TEMPLATES_DIR, ...segments), "utf8");
}

export async function scaffold(config) {
    const cwd = process.cwd();
    const projectPath = path.resolve(cwd, config.projectName);

    // pnpm 10+/11 defaults strictDepBuilds=true, so unapproved dependency build
    // scripts (e.g. esbuild pulled in by Vite) abort the install in a
    // non-interactive run. Downgrade it to a warning for all child pnpm
    // processes; respect an explicit override if the user already set one.
    if (config.packageManager === "pnpm" && process.env.pnpm_config_strict_dep_builds === undefined) {
        process.env.pnpm_config_strict_dep_builds = "false";
    }

    if (fs.existsSync(projectPath) && fs.readdirSync(projectPath).length > 0) {
        throw new Error(`Directory "${config.projectName}" already exists and is not empty.`);
    }

    console.log();
    console.log(pc.cyan("◆") + " Creating Vite + React app...");
    console.log();

    const template = config.typescript ? "react-ts" : "react";

    await run("npx", ["--yes", "create-vite@latest", config.projectName, "--template", template, "--no-interactive"]);

    // Persist the pnpm build-script decision before installing, so both this
    // install and the end user's later `pnpm install` succeed (see the function).
    if (config.packageManager === "pnpm") {
        writePnpmBuildConfig(projectPath);
    }

    console.log();
    console.log(pc.cyan("◆") + " Installing dependencies...");
    console.log();

    const baseInstall = baseInstallFor(config.packageManager);
    await run(baseInstall.cmd, baseInstall.args, { cwd: projectPath });

    console.log();
    console.log(pc.cyan("◆") + " Installing MUI (Material UI)...");
    console.log();

    const installer = installerFor(config.packageManager, false);
    await run(installer.cmd, [...installer.args, "@mui/material", "@emotion/react", "@emotion/styled"], { cwd: projectPath });

    if (config.typescript) {
        const devInstaller = installerFor(config.packageManager, true);
        await run(devInstaller.cmd, [...devInstaller.args, "@types/node"], { cwd: projectPath });
    }

    writeViteConfig(projectPath, config);
    writePathAliasConfig(projectPath, config);
    writeIndexCss(projectPath);

    if (config.addons.length > 0) {
        console.log();
        console.log(pc.cyan("◆") + ` Installing MUI add-ons: ${pc.dim(config.addons.join(", "))}`);
        console.log();

        await run(installer.cmd, [...installer.args, ...config.addons], { cwd: projectPath });
    }

    writeTheme(projectPath, config);
    writeApp(projectPath, config);

    if (config.state === "redux") {
        await setupRedux(projectPath, config);
    } else if (config.state === "zustand") {
        await setupZustand(projectPath, config);
    }

    writeMain(projectPath, config);

    await setupForms(projectPath, config);

    if (config.husky) {
        await setupHusky(projectPath, config);
    }

    await createInitialCommit(projectPath, config);
}

// Compose the initial-commit message, describing what the scaffold actually set
// up (language, UI library, state management, hooks, add-ons) so the project's
// first commit is self-documenting. The exact lines depend on the chosen config.
export function initialCommitMessage(config) {
    const lines = [
        `- Vite + React (${config.typescript ? "TypeScript" : "JavaScript"})`,
        "- MUI (Material UI) + Emotion with a starter theme",
    ];

    if (config.state === "redux") lines.push("- Redux Toolkit state management");
    else if (config.state === "zustand") lines.push("- Zustand state management");

    if (config.form === "formik") lines.push("- Formik form handling");
    else if (config.form === "react-hook-form") lines.push("- React Hook Form form handling");

    if (config.validation === "zod") lines.push("- Zod schema validation");
    else if (config.validation === "yup") lines.push("- Yup schema validation");

    if (config.husky) lines.push("- Husky + lint-staged + Prettier pre-commit hooks");

    if (config.addons?.length) lines.push(`- MUI add-ons: ${config.addons.join(", ")}`);

    return (
        "setup the project with the create-react-mui-kit\n\n" +
        lines.join("\n") +
        "\n\n" +
        "Co-authored-by: Nikunj Sonigara <nikunjsonigara987@gmail.com>"
    );
}

// Make an initial commit so the generated project starts from a clean, tracked
// baseline. Runs last so the whole scaffold (including any .husky/ hook files) is
// captured. Best-effort: git commit fails if the user has no git identity
// configured, so we warn and continue rather than abort an otherwise-successful
// scaffold. --no-verify skips the freshly-installed pre-commit hook so the
// baseline commit can't be blocked (or slowed) by lint-staged/tsc.
async function createInitialCommit(projectPath, config) {
    console.log();
    console.log(pc.cyan("◆") + " Creating initial commit...");
    console.log();

    const gitDir = path.join(projectPath, ".git");
    if (!fs.existsSync(gitDir)) {
        await run("git", ["init"], { cwd: projectPath });
    }

    try {
        await run("git", ["add", "-A"], { cwd: projectPath });
        await run("git", ["commit", "--no-verify", "-m", initialCommitMessage(config)], { cwd: projectPath });
    } catch {
        console.log(
            pc.yellow("⚠") +
                " Skipped the initial commit — configure git user.name and user.email, then commit manually."
        );
    }
}

// pnpm 11 defaults strictDepBuilds=true, so a later `pnpm install` in the
// generated project hard-fails (ERR_PNPM_IGNORED_BUILDS) on unapproved
// dependency build scripts that Vite pulls in (esbuild). Unlike create-next-app,
// create-vite leaves no pnpm-workspace.yaml behind, so we write one with an
// explicit decision:
//   - allowBuilds: esbuild: false -> a deliberate "don't run this build script"
//     (esbuild's platform binary ships via its optional dependency, so nothing
//     untrusted needs to execute at install time).
//   - strictDepBuilds: false       -> catch-all so a future native dependency
//     can't reintroduce the hard install failure.
// pnpm 11 reads these from pnpm-workspace.yaml, not .npmrc.
export function writePnpmBuildConfig(projectPath) {
    const wsPath = path.join(projectPath, "pnpm-workspace.yaml");
    const contents = `# Let \`pnpm install\` succeed without failing on dependency build scripts.
# See https://pnpm.io/settings#strictdepbuilds
strictDepBuilds: false
allowBuilds:
  esbuild: false
`;
    fs.writeFileSync(wsPath, contents);
}

// Turn a tsconfig-style import alias pattern (e.g. "@/*", "~/*") into the
// prefix used in import statements ("@", "~"). Falls back to "@" if empty.
export function aliasPrefixFor(importAlias) {
    const prefix = String(importAlias || "@/*")
        .replace(/\*$/, "")
        .replace(/\/$/, "");
    return prefix || "@";
}

function writeViteConfig(projectPath, config) {
    const ts = config.typescript;
    const alias = aliasPrefixFor(config.importAlias);
    const configFile = path.join(projectPath, ts ? "vite.config.ts" : "vite.config.js");

    const contents = `import path from "path"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "${alias}": path.resolve(__dirname, "./src"),
    },
  },
})
`;
    fs.writeFileSync(configFile, contents);
}

function writeIndexCss(projectPath) {
    const cssPath = path.join(projectPath, "src", "index.css");
    const contents = `html,
body,
#root {
  height: 100%;
  margin: 0;
}

body {
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}
`;
    fs.writeFileSync(cssPath, contents);

    const appCssPath = path.join(projectPath, "src", "App.css");
    if (fs.existsSync(appCssPath)) {
        fs.writeFileSync(appCssPath, "");
    }
}

function writePathAliasConfig(projectPath, config) {
    const alias = config.importAlias;

    if (config.typescript) {
        patchTsconfig(path.join(projectPath, "tsconfig.json"), alias, true);
        patchTsconfig(path.join(projectPath, "tsconfig.app.json"), alias, false);
    } else {
        const jsconfigPath = path.join(projectPath, "jsconfig.json");
        const jsconfig = {
            compilerOptions: {
                paths: {
                    [alias]: ["./src/*"],
                },
            },
        };
        fs.writeFileSync(jsconfigPath, JSON.stringify(jsconfig, null, 2) + "\n");
    }
}

function patchTsconfig(filePath, alias, isRoot) {
    if (!fs.existsSync(filePath)) {
        console.log(pc.yellow("⚠") + ` ${path.basename(filePath)} not found — skipping.`);
        return;
    }

    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = parseJsonc(raw);

    if (!parsed.compilerOptions) parsed.compilerOptions = {};
    parsed.compilerOptions.paths = {
        ...(parsed.compilerOptions.paths || {}),
        [alias]: ["./src/*"],
    };

    fs.writeFileSync(filePath, JSON.stringify(parsed, null, 2) + "\n");
}

function parseJsonc(s) {
    const stripped = s
        .replace(/\\"|"(?:\\"|[^"])*"|(\/\/[^\n\r]*|\/\*[\s\S]*?\*\/)/g, (m, g1) => (g1 ? "" : m));
    return JSON.parse(stripped);
}

function writeTheme(projectPath, config) {
    const themeDir = path.join(projectPath, "src", "theme");
    fs.mkdirSync(themeDir, { recursive: true });
    fs.writeFileSync(path.join(themeDir, config.typescript ? "index.ts" : "index.js"), readTemplate("mui", "theme.js"));
}

function writeApp(projectPath, config) {
    const ts = config.typescript;
    const appPath = path.join(projectPath, "src", ts ? "App.tsx" : "App.jsx");

    const hasIcons = config.addons.includes("@mui/icons-material");
    const stateSnippet = stateDemoSnippet(config);

    const iconImport = hasIcons
        ? `import FavoriteIcon from "@mui/icons-material/Favorite";\n`
        : "";
    const iconButton = hasIcons
        ? `          <IconButton color="primary" aria-label="like">
            <FavoriteIcon />
          </IconButton>\n`
        : "";

    const contents = ts
        ? `import Button from "@mui/material/Button";
import Container from "@mui/material/Container";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
${hasIcons ? 'import IconButton from "@mui/material/IconButton";\n' : ""}${iconImport}${stateSnippet.imports}
function App() {
${stateSnippet.hooks}  return (
    <Container maxWidth="sm" sx={{ py: 6 }}>
      <Stack spacing={3} sx={{ alignItems: "center" }}>
        <Typography variant="h3" component="h1" gutterBottom>
          create-react-mui-kit
        </Typography>
        <Typography variant="body1" color="text.secondary" sx={{ textAlign: "center" }}>
          React + Vite + MUI, pre-wired and ready to build.
        </Typography>
${stateSnippet.jsx}        <Stack direction="row" spacing={2}>
          <Button variant="contained">Primary</Button>
          <Button variant="outlined" color="secondary">
            Secondary
          </Button>
${iconButton}        </Stack>
      </Stack>
    </Container>
  );
}

export default App;
`
        : `import Button from "@mui/material/Button";
import Container from "@mui/material/Container";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
${hasIcons ? 'import IconButton from "@mui/material/IconButton";\n' : ""}${iconImport}${stateSnippet.imports}
function App() {
${stateSnippet.hooks}  return (
    <Container maxWidth="sm" sx={{ py: 6 }}>
      <Stack spacing={3} sx={{ alignItems: "center" }}>
        <Typography variant="h3" component="h1" gutterBottom>
          create-react-mui-kit
        </Typography>
        <Typography variant="body1" color="text.secondary" sx={{ textAlign: "center" }}>
          React + Vite + MUI, pre-wired and ready to build.
        </Typography>
${stateSnippet.jsx}        <Stack direction="row" spacing={2}>
          <Button variant="contained">Primary</Button>
          <Button variant="outlined" color="secondary">
            Secondary
          </Button>
${iconButton}        </Stack>
      </Stack>
    </Container>
  );
}

export default App;
`;

    fs.writeFileSync(appPath, contents);
}

function stateDemoSnippet(config) {
    const alias = aliasPrefixFor(config.importAlias);

    if (config.state === "redux") {
        return {
            imports: `import { useAppDispatch, useAppSelector } from "${alias}/store/hooks";
import { decrement, increment } from "${alias}/store/counterSlice";
`,
            hooks: `  const count = useAppSelector((s) => s.counter.value);
  const dispatch = useAppDispatch();

`,
            jsx: `        <Stack direction="row" spacing={2} sx={{ alignItems: "center" }}>
          <Button variant="outlined" onClick={() => dispatch(decrement())}>
            -
          </Button>
          <Typography variant="h5">{count}</Typography>
          <Button variant="outlined" onClick={() => dispatch(increment())}>
            +
          </Button>
        </Stack>
`,
        };
    }

    if (config.state === "zustand") {
        return {
            imports: `import { useCounterStore } from "${alias}/store/useCounterStore";
`,
            hooks: `  const { count, increment, decrement } = useCounterStore();

`,
            jsx: `        <Stack direction="row" spacing={2} sx={{ alignItems: "center" }}>
          <Button variant="outlined" onClick={decrement}>-</Button>
          <Typography variant="h5">{count}</Typography>
          <Button variant="outlined" onClick={increment}>+</Button>
        </Stack>
`,
        };
    }

    return { imports: "", hooks: "", jsx: "" };
}

function writeMain(projectPath, config) {
    const ts = config.typescript;
    const alias = aliasPrefixFor(config.importAlias);
    const srcDir = path.join(projectPath, "src");
    const mainPath = path.join(srcDir, ts ? "main.tsx" : "main.jsx");

    const hasRoboto = config.addons.includes("@fontsource/roboto");
    const hasNotistack = config.addons.includes("notistack");
    const hasRouter = config.addons.includes("react-router-dom");

    const robotoImports = hasRoboto
        ? `import "@fontsource/roboto/300.css";
import "@fontsource/roboto/400.css";
import "@fontsource/roboto/500.css";
import "@fontsource/roboto/700.css";
`
        : "";

    const reduxImports =
        config.state === "redux"
            ? `import { Provider } from "react-redux";
import { store } from "${alias}/store";
`
            : "";

    const notistackImport = hasNotistack ? `import { SnackbarProvider } from "notistack";\n` : "";
    const routerImport = hasRouter ? `import { BrowserRouter } from "react-router-dom";\n` : "";

    const openTags = [];
    const closeTags = [];
    if (config.state === "redux") {
        openTags.push(`<Provider store={store}>`);
        closeTags.unshift(`</Provider>`);
    }
    if (hasRouter) {
        openTags.push(`<BrowserRouter>`);
        closeTags.unshift(`</BrowserRouter>`);
    }
    openTags.push(`<ThemeProvider theme={theme}>`);
    closeTags.unshift(`</ThemeProvider>`);
    if (hasNotistack) {
        openTags.push(`<SnackbarProvider maxSnack={3}>`);
        closeTags.unshift(`</SnackbarProvider>`);
    }

    const indent = (lines, spaces) => lines.map((l) => " ".repeat(spaces) + l).join("\n");
    const tree = [
        indent(openTags, 4),
        "      <CssBaseline />",
        "      <App />",
        indent(closeTags, 4),
    ].join("\n");

    const contents = ts
        ? `import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import CssBaseline from "@mui/material/CssBaseline";
import { ThemeProvider } from "@mui/material/styles";
${robotoImports}${reduxImports}${routerImport}${notistackImport}import App from "${alias}/App";
import theme from "${alias}/theme";
import "${alias}/index.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
${tree}
  </StrictMode>
);
`
        : `import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import CssBaseline from "@mui/material/CssBaseline";
import { ThemeProvider } from "@mui/material/styles";
${robotoImports}${reduxImports}${routerImport}${notistackImport}import App from "${alias}/App";
import theme from "${alias}/theme";
import "${alias}/index.css";

createRoot(document.getElementById("root")).render(
  <StrictMode>
${tree}
  </StrictMode>
);
`;

    fs.writeFileSync(mainPath, contents);
}

async function setupRedux(projectPath, config) {
    console.log();
    console.log(pc.cyan("◆") + " Setting up Redux Toolkit...");
    console.log();

    const installer = installerFor(config.packageManager, false);
    await run(installer.cmd, [...installer.args, "@reduxjs/toolkit", "react-redux"], { cwd: projectPath });

    const srcDir = path.join(projectPath, "src");
    const storeDir = path.join(srcDir, "store");
    fs.mkdirSync(storeDir, { recursive: true });

    const ts = config.typescript;
    const storeExt = ts ? "ts" : "js";

    fs.writeFileSync(path.join(storeDir, `index.${storeExt}`), readTemplate("redux", `index.${storeExt}`));
    fs.writeFileSync(path.join(storeDir, `counterSlice.${storeExt}`), readTemplate("redux", `counterSlice.${storeExt}`));
    fs.writeFileSync(path.join(storeDir, `hooks.${storeExt}`), readTemplate("redux", `hooks.${storeExt}`));
}

async function setupZustand(projectPath, config) {
    console.log();
    console.log(pc.cyan("◆") + " Setting up Zustand...");
    console.log();

    const installer = installerFor(config.packageManager, false);
    await run(installer.cmd, [...installer.args, "zustand"], { cwd: projectPath });

    const storeDir = path.join(projectPath, "src", "store");
    fs.mkdirSync(storeDir, { recursive: true });

    const ts = config.typescript;
    const ext = ts ? "ts" : "js";
    fs.writeFileSync(path.join(storeDir, `useCounterStore.${ext}`), readTemplate("zustand", `useCounterStore.${ext}`));
}

// Packages needed for the chosen form/validation combo. react-hook-form talks to
// zod/yup through @hookform/resolvers; formik reads yup schemas natively (its
// `validationSchema`), so it needs no bridge.
export function formPackages(config) {
    const pkgs = [];
    if (config.form === "formik") pkgs.push("formik");
    else if (config.form === "react-hook-form") pkgs.push("react-hook-form");

    if (config.validation === "zod") pkgs.push("zod");
    else if (config.validation === "yup") pkgs.push("yup");

    if (config.form === "react-hook-form" && pkgs.length > 1) pkgs.push("@hookform/resolvers");

    return pkgs;
}

async function setupForms(projectPath, config) {
    const pkgs = formPackages(config);
    if (pkgs.length === 0) return;

    console.log();
    console.log(pc.cyan("◆") + ` Installing ${pkgs.join(", ")}...`);
    console.log();

    const installer = installerFor(config.packageManager, false);
    await run(installer.cmd, [...installer.args, ...pkgs], { cwd: projectPath });

    if (config.form === "formik" && config.validation === "zod") {
        console.log(
            pc.yellow("⚠") +
                " Formik has no built-in Zod support — add an adapter (e.g. zod-formik-adapter) to use Zod schemas."
        );
    }
}

async function setupHusky(projectPath, config) {
    console.log();
    console.log(pc.cyan("◆") + " Setting up Husky + lint-staged + Prettier...");
    console.log();

    const installer = installerFor(config.packageManager, true);
    // Pin lint-staged to ^16: its latest major (17) requires Node >=22.22.1,
    // which is above this kit's declared Node floor (>=22.0.0). npm/pnpm/bun
    // only warn on that engine mismatch and install it anyway, leaving the
    // pre-commit hook on an unsupported Node; yarn classic aborts outright.
    // ^16 needs only Node >=20.17, so it works across every supported version.
    await run(
        installer.cmd,
        [...installer.args, "husky@^8", "lint-staged@^16", "prettier"],
        { cwd: projectPath }
    );

    const pkgPath = path.join(projectPath, "package.json");
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    pkg.scripts = {
        ...pkg.scripts,
        prepare: "husky install",
        format: "prettier --check .",
        "format:fix": "prettier --write .",
        "lint:fix": "eslint --fix",
        ...(config.typescript ? { typecheck: "tsc --noEmit" } : {}),
    };
    delete pkg["lint-staged"];
    fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n");

    const gitDir = path.join(projectPath, ".git");
    if (!fs.existsSync(gitDir)) {
        await run("git", ["init"], { cwd: projectPath });
    }

    // Always npx: `yarn dlx` only exists in Yarn Berry (Yarn Classic 1.x fails
    // with "Command not found"), and husky is already a local devDependency
    // here, so npx runs the installed binary without fetching anything.
    await run("npx", ["husky", "install"], { cwd: projectPath });

    await run("git", ["config", "core.hooksPath", ".husky"], { cwd: projectPath });

    const huskyDir = path.join(projectPath, ".husky");
    if (!fs.existsSync(huskyDir)) fs.mkdirSync(huskyDir, { recursive: true });

    const hookCmd = config.typescript
        ? "npx tsc --noEmit && npx lint-staged"
        : "npx lint-staged";
    const preCommitPath = path.join(huskyDir, "pre-commit");
    fs.writeFileSync(preCommitPath, readTemplate("husky", "pre-commit").replace("__HOOK_CMD__", hookCmd));
    fs.chmodSync(preCommitPath, 0o755);

    const jsGlob = config.typescript ? "*.{js,jsx,ts,tsx}" : "*.{js,jsx}";
    const lintStagedConfig = {
        [jsGlob]: ["eslint --fix", "prettier --write"],
        "*.{json,css,scss,md,mdx,yml,yaml,html}": ["prettier --write"],
    };
    fs.writeFileSync(
        path.join(projectPath, ".lintstagedrc.json"),
        JSON.stringify(lintStagedConfig, null, 2) + "\n"
    );

    fs.writeFileSync(path.join(projectPath, ".prettierrc"), readTemplate("husky", "prettierrc.json"));
    fs.writeFileSync(path.join(projectPath, ".prettierignore"), readTemplate("husky", "prettierignore"));
}

function baseInstallFor(pm) {
    switch (pm) {
        case "pnpm":
            return { cmd: "pnpm", args: ["install"] };
        case "yarn":
            return { cmd: "yarn", args: ["install"] };
        case "bun":
            return { cmd: "bun", args: ["install"] };
        case "npm":
        default:
            return { cmd: "npm", args: ["install"] };
    }
}

function installerFor(pm, dev = true) {
    switch (pm) {
        case "pnpm":
            return { cmd: "pnpm", args: dev ? ["add", "-D"] : ["add"] };
        case "yarn":
            // yarn classic (v1) treats an `engines` mismatch on any dependency
            // (direct or transitive) as a hard error and aborts the install,
            // whereas npm/pnpm/bun only warn. --ignore-engines aligns yarn with
            // the others so the scaffold doesn't spuriously fail on a Node range
            // the kit already declares as supported.
            return { cmd: "yarn", args: dev ? ["add", "-D", "--ignore-engines"] : ["add", "--ignore-engines"] };
        case "bun":
            return { cmd: "bun", args: dev ? ["add", "-d"] : ["add"] };
        case "npm":
        default:
            return { cmd: "npm", args: dev ? ["install", "-D"] : ["install"] };
    }
}
