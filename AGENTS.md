# tevm-effect Contributor & Agent Guide

Follow the [Uphill rules](.agents/uphill/rules.md), which `uphill rules --write` rewrites from each metric's description: @.agents/uphill/rules.md

- **Language & Runtime**: Written in VibeLang (`.vibe`) targeting Effect `4.1.1` (`vibelang@0.0.15`), compiling to standard ESM JS + `.d.ts` declarations.
- **Version Control**: Use Jujutsu (`jj`) for all repository operations.
- **Aggressive Dependency Injection**:
  - Core modules under `src/` (outside `src/platform/node*` and test-only path helpers) must NEVER import `node:*` or touch Node/browser globals directly; `src/platform/wasm*` and `src/replay/` must also stay 100% platform-agnostic.
  - Every external boundary (chain config, native/remote engine, transport, state persistence, ABI/crypto codec, clock, filesystem, HTTP) must be an Effect `service` composed via `Layer`.
  - Use Effect `Stream` for reactive/collections data structures and `Scope`/`acquireRelease` for every resource handle and reversible EVM mutation.
  - Use typed VibeLang `error` declarations (`Data.TaggedError`) for every expected failure.
- **Validation**:
  - `pnpm run build`
  - `pnpm run typecheck`
  - `pnpm run lint`
  - `pnpm run format:check`
  - `pnpm test`
  - `pnpm run test:fuzz`
  - `pnpm run bench -- --smoke`
  - `cd formal && lake build` (Lean 4 formal verification — zero `sorry`, zero custom axioms)
  - `node scripts/check-package-exports.mjs`
- **Smithers (incremental CI)**: `PACKAGE.ts` mirrors the scripts above as cached targets; `.smithers/WORKSPACE.ts` declares the workspace and remote cache (`https://build.smithers.sh`).
  - `pnpm exec smthrs ci '//...'` runs build, typecheck, lint, format, test (including native `@evmts/zevm@0.1.0`), and factory drift; unchanged targets replay from `.smithers/cache`.
  - `pnpm exec smthrs run //:test-native` runs the native ZEVM and sibling `../voltaire` (`voltaire-effect-interop.test.vibe`) suites directly (only the sibling `voltaire-effect` suite is excluded from cached `//:test`).
  - After editing `.smithers/FACTORY.ts` or `.smithers/flows/**`, regenerate with `pnpm exec smthrs target //:factory-write --write`.
