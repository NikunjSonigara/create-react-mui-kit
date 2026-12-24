import prompts from "prompts";
import pc from "picocolors";
import { isValidProjectName } from "./utils.js";

const ADDON_CHOICES = [
    { title: "@mui/icons-material (Material icons)", value: "@mui/icons-material", selected: true },
    { title: "@fontsource/roboto (Roboto font)", value: "@fontsource/roboto", selected: true },
    { title: "@mui/lab (experimental components)", value: "@mui/lab", selected: false },
    { title: "@mui/x-data-grid (data grid)", value: "@mui/x-data-grid", selected: false },
    { title: "@mui/x-date-pickers (date/time pickers)", value: "@mui/x-date-pickers", selected: false },
    { title: "@mui/x-charts (charts)", value: "@mui/x-charts", selected: false },
    { title: "@mui/x-tree-view (tree view)", value: "@mui/x-tree-view", selected: false },
    { title: "notistack (snackbar stack)", value: "notistack", selected: false },
    { title: "react-router-dom (routing)", value: "react-router-dom", selected: false },
];

const onCancel = () => {
    console.log();
    console.log(pc.red("✖") + " Cancelled");
    process.exit(1);
};

function assertValidName(name) {
    if (!isValidProjectName(name)) {
        throw new Error(
            `Invalid project name: "${name}". Use letters, numbers, dashes, dots, ` +
                `tildes or underscores (optionally an npm scope) — no path separators.`
        );
    }
}

export async function promptConfig(args) {
    // A name passed on the CLI bypasses the interactive prompt's validation,
    // so guard it here before it ever reaches path.resolve()/spawn().
    if (args.projectName !== undefined) assertValidName(args.projectName);

    if (args.yes) {
        return {
            projectName: args.projectName || "my-app",
            typescript: args.typescript ?? true,
            importAlias: "@/*",
            packageManager: args.packageManager || "npm",
            husky: args.husky ?? true,
            state: args.state || "redux",
            form: args.form || "react-hook-form",
            validation: args.validation || "zod",
            addons: ["@mui/icons-material", "@fontsource/roboto"],
        };
    }

    const questions = [];

    if (!args.projectName) {
        questions.push({
            type: "text",
            name: "projectName",
            message: "Project name:",
            initial: "my-app",
            validate: (v) => (isValidProjectName(v) ? true : "Invalid project name"),
        });
    }

    if (args.typescript === undefined) {
        questions.push({
            type: "toggle",
            name: "typescript",
            message: "Use TypeScript?",
            initial: true,
            active: "yes",
            inactive: "no",
        });
    }

    questions.push({
        type: "text",
        name: "importAlias",
        message: "Import alias:",
        initial: "@/*",
    });

    if (!args.packageManager) {
        questions.push({
            type: "select",
            name: "packageManager",
            message: "Package manager:",
            choices: [
                { title: "npm", value: "npm" },
                { title: "pnpm", value: "pnpm" },
                { title: "yarn", value: "yarn" },
                { title: "bun", value: "bun" },
            ],
            initial: 0,
        });
    }

    if (args.husky === undefined) {
        questions.push({
            type: "toggle",
            name: "husky",
            message: "Set up Husky + lint-staged (pre-commit hooks)?",
            initial: true,
            active: "yes",
            inactive: "no",
        });
    }

    if (!args.state) {
        questions.push({
            type: "select",
            name: "state",
            message: "State management:",
            choices: [
                { title: "Redux Toolkit", value: "redux" },
                { title: "Zustand", value: "zustand" },
                { title: "None", value: "none" },
            ],
            initial: 0,
        });
    }

    if (!args.form) {
        questions.push({
            type: "select",
            name: "form",
            message: "Form handling:",
            choices: [
                { title: "React Hook Form", value: "react-hook-form" },
                { title: "Formik", value: "formik" },
                { title: "None", value: "none" },
            ],
            initial: 0,
        });
    }

    if (!args.validation) {
        questions.push({
            type: "select",
            name: "validation",
            message: "Schema validation:",
            choices: [
                { title: "Zod", value: "zod" },
                { title: "Yup", value: "yup" },
                { title: "None", value: "none" },
            ],
            initial: 0,
        });
    }

    questions.push({
        type: "multiselect",
        name: "addons",
        message: "Pre-install MUI add-ons:",
        choices: ADDON_CHOICES,
        hint: "(space to toggle, enter to confirm)",
        instructions: false,
    });

    const answers = await prompts(questions, { onCancel });

    return {
        projectName: args.projectName || answers.projectName,
        typescript: args.typescript ?? answers.typescript,
        importAlias: answers.importAlias || "@/*",
        packageManager: args.packageManager || answers.packageManager,
        husky: args.husky ?? answers.husky ?? true,
        state: args.state || answers.state || "redux",
        form: args.form || answers.form || "none",
        validation: args.validation || answers.validation || "none",
        addons: answers.addons || [],
    };
}
