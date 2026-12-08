# tevm-effect Contributor & Agent Guide

Follow the [Uphill rules](.agents/uphill/rules.md), which `uphill rules --write` rewrites from each metric's description: @.agents/uphill/rules.md

- **Tevm Ecosystem Position**: `@tevm/effect` (`evmts/tevm-effect`) is the Effect 4 execution-node layer of the Tevm Ethereum stack, built on **ZEVM** (`@evmts/zevm`) and **Voltaire** (`@tevm/voltaire`). Sibling node: **`tevm`** (`evmts/tevm`, viem-compatible TypeScript client & bundler plugins). Downstream apps include **Stax** (`evmts/stax`) and **Tevm Games** (`evmts/tevm-games`).
- **Language & Runtime**: Written in VibeLang (`.vibe`) targeting Effect `4.1.1` (`vibelang@0.0.15`), compiling to standard ESM JS + `.d.ts` declarations (`node` `^22.22.3 || >=24.11.1`).
- **Version Control**: Use Jujutsu (`jj`) for all repository operations.
- **Aggressive Dependency Injection**:
  - Core modules under `src/` (outside `src/platform/node*` and test-only path helpers) must NEVER import `node:*` or touch Node/browser globals directly; `src/platform/wasm*` and `src/replay/` must also stay 100% platform-agnostic.
  - Every external boundary (chain config, native/remote engine, transport, state persistence, ABI/crypto codec, clock, filesystem, HTTP) must be an Effect `service` composed via `Layer`.
  - Use Effect `Stream` for reactive/collections data structures and `Scope`/`acquireRelease` for every resource handle and reversible EVM mutation.
  - Use typed VibeLang `error` declarations (`Data.TaggedError`) for every expected failure.
- **ZEVM Full-Client (`flat_lsm`) Config**:
  - `StorageEngine` (`"flat_lsm" | "legacy_disk"`) and `NativeNodeConfig` (`chainId`, `hardfork`, `datadir`, `storageEngine`, `cacheMb`, `historyRetention`, `era1Dir`, `genesisAllocPath`, `allowEngineMethods`) live in `src/services/backend.vibe`.
  - `ZevmBackendNode` (`src/platform/node.vibe` + `src/platform/node-backend.ts`) maps camelCase `NativeNodeConfig` fields to `@evmts/zevm` snake_case keys and preserves the `@evmts/zevm@0.1.0` `{ chain_id }` fallback only when no full-client fields are passed.
- **Documentation & Link Hygiene**:
  - Keep `README.md`, `AGENTS.md`, and `docs/post-quantum.md` synchronized with `package.json` exports; Uphill's `architecture.ts` metric validates export source paths and local Markdown links across those three files.
- **Validation**:
  - `pnpm run build`
  - `pnpm run typecheck`
  - `pnpm run lint`
  - `pnpm run format:check`
  - `pnpm test`
  - `pnpm run test:fuzz`
  - `pnpm run bench -- --smoke`
  - `pnpm run formal` (`cd verify/lean && lake build` — Lean 4 `v4.35.0`, zero `sorry`, zero custom axioms)
  - `node scripts/check-package-exports.mjs`
  - `node --test scripts/skill.test.mjs` (after a build: runs `examples/skill/` and checks `skills/tevm-effect/SKILL.md` against `dist/`)
- **Smithers (Contributor Incremental CI & Factory — not required at runtime)**:
  - `PACKAGE.ts` mirrors the scripts above as cached targets; `.smithers/WORKSPACE.ts` declares the workspace and remote cache (`https://build.smithers.sh`).
  - `pnpm exec smthrs ci '//...'` runs build, typecheck, lint, format, hermetic test (including native `@evmts/zevm`), and factory drift; unchanged targets replay from `.smithers/cache`.
  - `pnpm exec smthrs run //:test-native` runs the native ZEVM and sibling `../voltaire` (`voltaire-effect-interop.test.vibe`) suites directly (only the sibling `voltaire-effect` suite is excluded from cached `//:test`).
  - After editing `.smithers/FACTORY.ts` or `.smithers/flows/**`, regenerate `.smithers/factory.json` and `.smithers/home.json` with `pnpm exec smthrs target //:factory-write --write` (never hand-edit generated files).
