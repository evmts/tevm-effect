# tevm-effect (`@tevm/effect`)

[![CI](https://github.com/evmts/tevm-effect/actions/workflows/ci.yml/badge.svg)](https://github.com/evmts/tevm-effect/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Formal Verification: Lean 4](https://img.shields.io/badge/Formal-Lean%204%20(0%20sorry)-brightgreen.svg)](./formal/TevmEffectFormal.lean)

An Effect-native, aggressively dependency-injected Ethereum execution & developer node powered by **[ZEVM](https://github.com/evmts/zevm)** and **[Voltaire](https://github.com/evmts/voltaire)** (`@tevm/voltaire`), written in **[VibeLang](https://vibelang.sh)** targeting **Effect 4** (emitting standard ESM JavaScript + `.d.ts` declarations for both VibeLang and Effect 4 TypeScript consumers).

## Upgrading from the legacy package

Version 2 introduces a new public API built on Effect 4. Applications using the legacy utilities can pin their existing 1.x prerelease while migrating. Import the Node backend from `@tevm/effect/platform/node`, the WebAssembly backend from `@tevm/effect/platform/wasm`, the Workers-safe OP Stack fork replay engine from `@tevm/effect/replay`, Voltaire & post-quantum adapters from `@tevm/effect/voltaire`, and the in-memory backend from `@tevm/effect/testing`.

## Architecture — Everything Is a Composable Effect Service

Core `@tevm/effect`, `@tevm/effect/platform/wasm`, and `@tevm/effect/replay` have **zero `node:*` imports** and run identically on Node, Bun, Deno, browsers, and Cloudflare Workers by swapping Layers:

| Service | Purpose | Built-in Layers |
| --- | --- | --- |
| `Common` | Chain ID, hardfork (`frontier`..`osaka`), gas limit, mining & fork config | `TevmLocalCommon`, `AnvilCommon`, `MainnetCommon`, `SepoliaCommon`, `HoleskyCommon`, `HoodiCommon`, `OptimismCommon`, `BaseCommon`, `ArbitrumCommon`, `makeCommonLayer`, combinators `withChainId`, `withHardfork`, `withMining`, `withFork` |
| `ZevmBackend` | Platform-agnostic low-level engine & light-client boundary | `ZevmBackendNode` (`@tevm/effect/platform/node`), `ZevmBackendWasm` (`@tevm/effect/platform/wasm`), `ZevmBackendMemory` (`@tevm/effect/testing`), `ZevmBackendFromTransport` (remote HTTP/browser/Worker) |
| `Evm` | Serialized (`Semaphore`), scoped (`acquireRelease`), observable (`PubSub` + `Stream<EngineEvent>`) execution engine | `EvmLive` |
| `Transport` | Dependency-injected JSON-RPC transport | `TransportFromEvm`, `HttpTransport` (Effect `HttpClient`), `testTransport`, `fallbackTransport`, decorators `withTransportRetry`, `withTransportTimeout`, `withTransportLogging`, `withTransportCache`, `withTransportRateLimit`, `withTransportHooks`, `TransportWithPredeploys` |
| `StateStorage` | State dump & checkpoint persistence | `StateStorageMemory` (Effect `Ref`), `StateStorageFileSystem` (Effect `FileSystem` + `Path`) |
| `AbiCodec` | ABI encoding/decoding & Keccak-256 | `AbiCodecZevm` (zero-dep `web3_sha3`), `VoltaireAbiCodecLive` (`@tevm/effect/voltaire`, full dynamic Solidity ABI + local Keccak-256), `VoltaireAbiCodec(adapter)` |
| `Signer` | Transaction & EIP-191 message signing | `SignerManagedAccount`, scoped `SignerImpersonated` (auto-revokes on Scope exit), `SignerLocalVoltaire` (`@tevm/effect/voltaire`, Secp256k1), `SignerMlDsa` & `SignerLeanSphincs` (`@tevm/effect/voltaire`, EIP-8141 post-quantum) |
| `PostQuantumCrypto` | NIST FIPS-204 ML-DSA, FIPS-203 ML-KEM, Keccak-256 `LeanSphincs`, and EIP-8141 Type `0x06` Frame Transactions | `PostQuantumCryptoLive` (`@tevm/effect/voltaire`) |
| `CallEngine` / `ReplayRpc` / `ReplayMeter` | Workers-safe async fork simulation & `callTracer` replay engine | `wasmCallEngine`, `callEngineFromFunction`, `ReplayRpcLayer`, `ReplayMeterLive`, `ReplayMeterNoop` (`@tevm/effect/replay`) |
| `NonceManager` | Fiber-safe concurrent monotonic nonce tracking | `NonceManagerLive` (`Semaphore` + `Ref`) |
| `Predeploys` | Declarative Layer-composed contract predeployment | `makePredeploysLayer`, `withPredeploy`, `withPredeploys`, `installPredeploys`, `TransportWithPredeploys` |
| `LightClient` | Proof-backed, consensus-anchored ZEVM light client | `LightClientLive` + reactive `syncStream` |
| `SubscriptionManager` | Platform-agnostic `eth_subscribe` / `eth_unsubscribe` multiplexer | `SubscriptionManagerLive` (`PubSub` + `Stream` + scoped fibers) |
| Ambient `Context.Reference` | Effect 4 zero-plumbing config | `RpcTimeout`, `RpcTracing`, `BlockPollInterval`, `DefaultGasLimit` (`withRpcTimeout`, `withRpcTracing`, `withBlockPollInterval`, `withDefaultGasLimit`) |

## Effect Streams as First-Class Data Structures

- `blockStream` — historical backfill + live watching (TestClock-friendly, backpressure-aware)
- `transactionStream` — flat stream of `TransactionObject`s across blocks
- `logStream` — chunked historical backfill + live watching
- `contractEventStream` — decoded event stream via injected `AbiCodec`
- `receiptStream` — concurrent receipt resolution
- `accountBalanceStream` — reactive balance watcher deduplicated via `Stream.changesWith`
- `stateAccountStream` — stream over all accounts in `zevm_dumpState`
- `Evm.events` & `SubscriptionManager.notifications` — live `PubSub`-backed streams

## Effect-Native Superpowers & Typed Errors

- **`withSnapshot(effect)`**: Takes a ZEVM snapshot and guarantees `zevm_revert` on normal completion, typed error, or fiber interruption.
- **`withImpersonation(address, effect)`** & **`SignerImpersonated(address)`**: Automatically stops impersonating on Scope exit.
- **Bound Contracts**: `bindContract({ address, abi })` returns `{ read, write, events }` as pure Effects over `Transport | AbiCodec`.
- **Revert Decoding**: `decodeRevertReason` + `formatRevertReason` (`ErrorString`, `Panic`, ABI `Custom`, `Raw`) powered by `@tevm/voltaire/Abi`.
- **Platform-Agnostic HTTP JSON-RPC Server**: `makeJsonRpcHttpRouter` (`effect/http`) testable without a socket via `HttpRouter.toHttpEffect`, plus `serveJsonRpcNode` in `@tevm/effect/platform/node`.
- **Complete ZEVM RPC Coverage**: `eth_*`, `zevm_*` (state, mining, snapshots, impersonation, time, fork, txpool, metadata), `debug_*`, `engine_*` (V1–V6), and `zevm_lightSyncStatus`.

## WebAssembly & OP Stack Fork Replay (`@tevm/effect/platform/wasm`, `@tevm/effect/replay`)

- **`ZevmBackendWasm({ module | bytes | url })`** (`@tevm/effect/platform/wasm`) — WebAssembly `ZevmBackend` Layer backed by `@evmts/zevm`'s browser/WASI reactor with zero `node:*` imports (accepts a precompiled `WebAssembly.Module` on Cloudflare Workers, raw bytes, or a fetchable URL).
- **`forkSimulate` & `forkTraceTransaction`** (`@tevm/effect/replay`) — async, Workers-safe fork simulation and `callTracer` transaction replay with lazy RPC state hydration, OP Stack `0x7e` deposit transaction support, and bundled `@tevm/effect/zevm-call.wasm` engine (`wasmCallEngine(WasmSource.Module | WasmSource.Bytes | WasmSource.Url)`).
- **OP Stack & Base Fork Schedules** (`@tevm/effect/replay`) — `BASE_MAINNET_REPLAY`, `BASE_SEPOLIA_REPLAY`, `ETH_MAINNET_REPLAY`, `chainConfigForId`, `replayRulesAt`, `isB20Address`, `isGuardedPrecompile`, `effectiveGasPrice`, `intrinsicGas`, `buildCallFrameTree`, and `decodeErrorStringRevert`.

## Voltaire integration (`@tevm/effect/voltaire`)

Signing, hashing and post-quantum operations use the `Crypto` service from this entry point. It defaults to the implementation in `@tevm/voltaire/CryptoService` (Voltaire 0.7 or later). Supply another backend with `Layer.succeed(Crypto, backend)`. Use `fromCryptoResult` to preserve a Voltaire operation’s error type in the Effect error channel. The transport adapters below also support clients built with `voltaire-effect`.

- `VoltaireAbiCodecLive` — drop-in `AbiCodec` Layer powered by `@tevm/voltaire/Abi` + `Keccak256`.
- `toVoltaireTransport()` — matches `voltaire-effect` v2's `Transport` contract (`request` + `requestBatch`).
- `toEip1193Provider()` — plug directly into `voltaire-effect` v2's `CustomTransport(provider)` so `voltaire-effect`'s `getChainId`, `getBalance`, `Contract`, `Multicall`, `Ens`, and `Streams` execute directly against in-process ZEVM!
- `SignerLocalVoltaire(privateKey)` — local Secp256k1 signer powered by `@tevm/voltaire`.
- `PostQuantumCrypto` / `PostQuantumCryptoLive`, `SignerMlDsa(level, secretKey)`, and `SignerLeanSphincs(seed, preset)` — FIPS-204 ML-DSA, FIPS-203 ML-KEM, Keccak-256 `LeanSphincs`, and EIP-8141 Frame Transactions (see [`docs/post-quantum.md`](./docs/post-quantum.md)).

## Quick Example (VibeLang)

```vibe
import {
  AnvilCommon,
  bindContract,
  blockStream,
  makePredeploysLayer,
  tevmMineDetailed,
  TevmEngineLayer,
  TransportWithPredeploys,
  withSnapshot,
} from "@tevm/effect"
import { ZevmBackendNode } from "@tevm/effect/platform/node"
import { VoltaireAbiCodecLive } from "@tevm/effect/voltaire"

const contractAddr = "0x0000000000000000000000000000000000004242" as const
const abi = [{ type: "function", name: "answer", inputs: [], outputs: [{ name: "", type: "uint256" }] }] as const

const Stack = Layer.merge(
  Layer.provide(
    TransportWithPredeploys,
    Layer.merge(
      Layer.provide(TevmEngineLayer, Layer.merge(AnvilCommon, ZevmBackendNode())),
      makePredeploysLayer([
        { name: "Answer", address: contractAddr, deployedBytecode: "0x602a60005260206000f3" },
      ]),
    ),
  ),
  VoltaireAbiCodecLive,
)

export effect function main() {
  provide Stack {
    const answer = try withSnapshot(bindContract({ address: contractAddr, abi }).read<bigint>("answer"))
    try Console.log("Answer from native Zig ZEVM + Voltaire ABI:", answer)

    try tevmMineDetailed({ blocks: 2 })
    for try (const block of blockStream({ fromBlock: 0n, toBlock: 2n })) {
      try Console.log("block:", block.number, block.hash)
    }
  }
}
```

## Development

```bash
pnpm install
pnpm run build
pnpm run typecheck
pnpm run lint
pnpm run format:check
pnpm test
pnpm run test:fuzz
node scripts/check-package-exports.mjs
pnpm exec smthrs ci '//...'
```

### Formal Verification (Lean 4)

[`formal/TevmEffectFormal.lean`](./formal/TevmEffectFormal.lean) mechanically proves (Lean 4 `v4.32.0`, `-DwarningAsError=true`, zero `sorry`, zero custom axioms):

- `ZevmBackendMemory` snapshot/revert stack discipline (exact state restoration, self- and newer-snapshot invalidation `sid' ≥ sid`, preservation of older nested snapshots, unknown-ID no-op, and `withSnapshot` resource safety across success/failure/interruption).
- EIP-1559 `effectiveGasPrice` upper bound (`effectiveGasPrice ≤ maxFeePerGas`), base-fee floor, priority-tip cap, exact Yellow Paper `min(maxFeePerGas, baseFee + maxPriorityFeePerGas)` equivalence, and monotonicity.
- Transaction `intrinsicGas` lower bounds (`≥ 21,000` call, `≥ 53,000` create).

```bash
cd formal && lake build
```

### Fuzz Testing

High-iteration `@effect/vitest` property & state-machine fuzzing (`src/testing/fuzz.test.vibe` and `src/services/properties.test.vibe`) exercises randomized snapshot/revert action sequences against a reference model, EIP-1559 gas pricing invariants, intrinsic gas monotonicity, total hex parsing, and ML-DSA-44 1-bit tamper rejection:

```bash
pnpm run test:fuzz
```

### Benchmarks

[`bench/run.ts`](./bench/run.ts) measures warmup-stabilized p50/p95/p99 latency and ops/sec across memory backend RPC calls, snapshot/mutate/revert roundtrips, EIP-1559 `effectiveGasPrice` throughput, and post-quantum FIPS-204 ML-DSA-44 sign/verify throughput:

```bash
pnpm run build && pnpm run bench
pnpm run bench -- --smoke
```

The hermetic `pnpm test` suite exercises the native Zig `@evmts/zevm` binary automatically via its devDependency (`ZEVM_MODULE_PATH` or a sibling `../zevm` checkout overrides it). When a sibling `../voltaire/packages/voltaire-effect` checkout (or `VOLTAIRE_EFFECT_PATH`) is present, `pnpm test` and `pnpm exec smthrs run //:test-native` also run live `voltaire-effect` v2 cross-repo interop tests.

## npm releases

Run the **Release** workflow on `main` after updating the package version and lockfile. The workflow runs CI, packs the tested build and publishes the archive with provenance. Configure the npm trusted publisher on `@tevm/effect` for `evmts/tevm-effect`, workflow `release.yml`, with direct publishing enabled and the environment field empty. This repository publishes stable major versions 2 and above. Bundler maintains the 1.x line under the `legacy` tag.
