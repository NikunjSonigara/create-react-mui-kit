# Changelog

All notable changes to this project are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.3.1] - 2026-12-22

### Fixed

- **pnpm projects: end-user `pnpm install` no longer fails.** Scaffolded pnpm
  apps now ship a valid `pnpm-workspace.yaml` that resolves pnpm 11's
  `ERR_PNPM_IGNORED_BUILDS` for the dependency build scripts Vite pulls in
  (`esbuild`). Unlike `create-next-app`, `create-vite` leaves no such file
  behind, so we create one with an explicit, valid decision.

## [0.3.0] - 2026-12-22

### Changed

- **BREAKING: minimum Node.js is now 22** (was 18). The generated app's
  toolchain requires it — Vite 7 needs Node 20.19+/22.12+, pnpm 11's binary
  needs `node:sqlite` (Node ≥22.13), and lint-staged's listr2 requires
  Node ≥22.13. `engines`, the runtime check, and the docs were updated to match.

### Fixed

- **pnpm 11:** the scaffold no longer aborts during install with
  `ERR_PNPM_IGNORED_BUILDS` (pnpm 11 defaults `strictDepBuilds=true`).

### Added

- Continuous integration on every push/PR: unit tests on Node 22/24 plus an
  end-to-end scaffold-and-build across npm, pnpm, yarn, and bun.

## [0.2.0] - 2026-12-22

### Fixed

- **Argument parsing:** boolean flags no longer consume the project name. Orders
  like `create-react-mui-kit --pnpm my-app` and `--no-husky my-app` now keep
  `my-app` as the project name.
- **Project name validation** now runs on every path (including `--yes` and a
  name passed directly as an argument), rejecting invalid names and path
  traversal before any file system or process operation.
- **Import alias:** the alias prefix used by the Vite config, the demo `App`,
  and the `main` entry wiring is derived from the chosen import alias via a
  shared, testable helper instead of ad-hoc string slicing.

### Added

- Unit test suite (`node --test`) covering argument parsing, name validation,
  and the import-alias helper.
- The publish workflow now runs `npm test` before publishing.

## [0.1.1] - 2026-04-20

### Added

- npm publishing via OIDC trusted publisher, package metadata, and README
  badges.
- Scaffolder support across all package managers (npm, pnpm, yarn, bun).

## [0.1.0] - 2026-04-20

### Added

- Initial release: scaffold a React (Vite) app with MUI (Material UI) and
  Emotion pre-integrated — a starter theme, `<ThemeProvider>` + `<CssBaseline />`
  wiring, optional MUI add-ons, optional state management (Redux Toolkit or
  Zustand), and Husky + lint-staged + Prettier setup.

[Unreleased]: https://github.com/NikunjSonigara/create-react-mui-kit/compare/v0.3.1...HEAD
[0.3.1]: https://github.com/NikunjSonigara/create-react-mui-kit/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/NikunjSonigara/create-react-mui-kit/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/NikunjSonigara/create-react-mui-kit/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/NikunjSonigara/create-react-mui-kit/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/NikunjSonigara/create-react-mui-kit/releases/tag/v0.1.0
