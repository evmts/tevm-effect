# tevm-effect (`@tevm/effect`)

[![CI](https://github.com/evmts/tevm-effect/actions/workflows/ci.yml/badge.svg)](https://github.com/evmts/tevm-effect/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Formal Verification: Lean 4](https://img.shields.io/badge/Formal-Lean%204%20(0%20sorry)-brightgreen.svg)](./verify/lean/TevmEffectFormal.lean)

An Effect-native, dependency-injected Ethereum execution and developer node powered by **[ZEVM](https://zevm.sh)** (`@evmts/zevm`) and **[Voltaire](https://voltaire.tevm.sh)** (`@tevm/voltaire`), written in **[VibeLang](https://vibelang.sh)** targeting **Effect 4** and emitting standard ESM JavaScript + `.d.ts` declarations for VibeLang and TypeScript consumers.

## Installation

Requires Node.js `^22.22.3 || >=24.11.1` (for the Node platform adapter) or any modern ES runtime (Bun, Deno, browsers, Cloudflare Workers) for core, WASM, and replay entrypoints.

```bash
pnpm add @tevm/effect effect
```

Run `npm view @tevm/effect version` to check the current release. Version 2.0.0 introduced the Effect 4 API. To try the 2.0.1 checkout before publication, build and install its tarball.

```bash
# in a clone of evmts/tevm-effect
pnpm install --frozen-lockfile && pnpm run build && npm pack --ignore-scripts

# in your project
npm install ../tevm-effect/tevm-effect-2.0.1.tgz effect@4.2.1
```

Install optional peer dependencies only for the adapters you use:

```bash
# Native Node-API ZEVM backend (@tevm/effect/platform/node)
pnpm add @evmts/zevm

# Full Solidity ABI codec, Keccak-256, local Secp256k1 & post-quantum signers (@tevm/effect/voltaire)
# @tevm/effect/replay loads @tevm/voltaire lazily when hashing contract bytecode (unless ReplayKeccakLayer is provided)
pnpm add @tevm/voltaire

# Node HTTP JSON-RPC server (serveJsonRpcNode in @tevm/effect/platform/node)
# Loaded lazily when serveJsonRpcNode is built; ZevmBackendNode does not require it
pnpm add @effect/platform-node
```

## Coding agents

```bash
npx skills add evmts/tevm-effect --skill tevm-effect
```

[`skills/tevm-effect/SKILL.md`](./skills/tevm-effect/SKILL.md) tells an agent which package it has, lists each entry point with the peers it imports, and holds two offline examples from [`examples/skill/`](./examples/skill/). After a build, `node --test scripts/skill.test.mjs` runs both examples and checks every name in the skill against `dist/`. This repository has no MCP server.

## Tevm Stack & Choosing a Package

`@tevm/effect` is the Effect 4 execution-node layer in the **[Tevm](https://tevm.sh)** Ethereum stack:

| Layer | Projects | Role |
| --- | --- | --- |
| **Primitives & Crypto** | **[Voltaire](https://voltaire.tevm.sh)** (`evmts/voltaire`) | Ethereum primitives, Solidity ABI, Keccak-256, and native cryptography |
| **EVM Engines** | **[Guillotine](https://guillotine.tevm.sh)** (`evmts/guillotine`), **[guillotine-mini](https://mini.tevm.sh)** (`evmts/guillotine-mini`) | High-performance 3-tier Zig EVM (JIT, Block-STM, L2s) and minimal spec-first Zig/WASM reference EVM |
| **Execution Nodes** | **[ZEVM](https://zevm.sh)** (`evmts/zevm`), **[Tevm](https://tevm.sh)** (`evmts/tevm`), **`@tevm/effect`** (`evmts/tevm-effect`) | Embeddable Zig full/light node (`flat_lsm`), viem-compatible TypeScript node & toolkit, and Effect 4 DI node |
| **App Frameworks & Apps** | **[Stax](https://stack.tevm.sh)** (`evmts/stax`), **[Tevm Games](https://games.tevm.sh)** (`evmts/tevm-games`) | Local-first full-stack Ethereum framework & Simulator Studio; browser arcade with verifiable state channels on Base |
| **Benchmarks** | **[benchmark-methodology](https://github.com/evmts/benchmark-methodology)**, **[evm-client-benchmarks](https://github.com/evmts/evm-client-benchmarks)** | Reproducible cross-client EVM benchmarking methodology and harness |

Choose the right entrypoint for your project:

- **Choose `@tevm/effect`** when building Effect 4 or VibeLang applications that need typed dependency injection (`Layer`), `Scope`-managed native/WASM resource lifecycles, typed `Data.TaggedError` error channels, `Stream`-native block/log/event pipelines, and zero-`node:*` portability across Node, Bun, Deno, browsers, and Cloudflare Workers.
- **Choose [`tevm`](https://tevm.sh)** when you want a viem-compatible TypeScript client (`createMemoryClient`, `createFullClient`, `createLightClient`), Solidity bundler plugins, contract helpers, CLI, or MCP server with standard Promise APIs.
- **Choose raw [`@evmts/zevm`](https://zevm.sh) or [`@tevm/voltaire`](https://voltaire.tevm.sh)** directly when embedding the Zig node / C ABI without an Effect service layer or using standalone Ethereum primitives and cryptography.

## Upgrading from 1.x

Version `2.0.0` introduces an Effect 4 API split across dedicated subpath exports. Applications on 1.x prereleases can stay pinned while migrating:

- `@tevm/effect` — core services, actions, streams, HTTP router, and composed layers (zero `node:*` imports)
- `@tevm/effect/platform/node` — `ZevmBackendNode` and `serveJsonRpcNode`
- `@tevm/effect/platform/wasm` — `ZevmBackendWasm` (Cloudflare Workers, browsers, Node)
- `@tevm/effect/replay` — Workers-safe OP Stack / Ethereum fork simulation and `callTracer` replay
- `@tevm/effect/zevm-call.wasm` — bundled stateless call-level WASM engine for `@tevm/effect/replay`
- `@tevm/effect/voltaire` — `VoltaireAbiCodecLive`, `VoltaireAbiCodec`, `toVoltaireTransport`, `toEip1193Provider`, `SignerLocalVoltaire`, and post-quantum EIP-8141 services
- `@tevm/effect/testing` — `ZevmBackendMemory` and `DEFAULT_DEV_ACCOUNTS`

## Architecture — Composable Effect Services

Core `@tevm/effect`, `@tevm/effect/platform/wasm`, and `@tevm/effect/replay` contain **zero `node:*` imports** and run on Node, Bun, Deno, browsers, and Cloudflare Workers by swapping Layers:

| Service | Purpose | Built-in Layers |
| --- | --- | --- |
| `Common` | Chain ID, hardfork (`frontier`..`osaka`), gas limit, mining, and fork config | `TevmLocalCommon`, `AnvilCommon`, `MainnetCommon`, `SepoliaCommon`, `HoleskyCommon`, `HoodiCommon`, `OptimismCommon`, `BaseCommon`, `ArbitrumCommon`, `makeCommonLayer`, combinators `withChainId`, `withHardfork`, `withMining`, `withFork` |
| `ZevmBackend` | Platform-agnostic low-level engine and light-client boundary (`NativeNodeConfig`, `StorageEngine`) | `ZevmBackendNode` (`@tevm/effect/platform/node`), `ZevmBackendWasm` (`@tevm/effect/platform/wasm`), `ZevmBackendMemory` (`@tevm/effect/testing`), `ZevmBackendFromTransport` |
| `Evm` | Serialized (`Semaphore`), scoped (`acquireRelease`), observable (`PubSub` + `Stream<EngineEvent>`) execution engine | `EvmLive` |
| `Transport` | Dependency-injected JSON-RPC transport | `TransportFromEvm`, `HttpTransport` (Effect `HttpClient`), `testTransport`, `fallbackTransport`, decorators `withTransportRetry`, `withTransportTimeout`, `withTransportLogging`, `withTransportCache`, `withTransportRateLimit`, `withTransportHooks`, `TransportWithPredeploys` |
| `StateStorage` | State dump and checkpoint persistence | `StateStorageMemory` (Effect `Ref`), `StateStorageFileSystem` (Effect `FileSystem` + `Path`) |
| `AbiCodec` | ABI encoding/decoding and Keccak-256 | `AbiCodecZevm` (zero-dep `web3_sha3`), `VoltaireAbiCodecLive` (`@tevm/effect/voltaire`), `VoltaireAbiCodec(adapter)` |
| `Signer` | Transaction and EIP-191 message signing | `SignerManagedAccount`, scoped `SignerImpersonated`, `SignerLocalVoltaire` (`@tevm/effect/voltaire`, Secp256k1), `SignerMlDsa` & `SignerLeanSphincs` (`@tevm/effect/voltaire`, EIP-8141 post-quantum) |
| `PostQuantumCrypto` | NIST FIPS-204 ML-DSA, FIPS-203 ML-KEM, Keccak-256 `LeanSphincs`, and EIP-8141 Type `0x06` Frame Transactions | `PostQuantumCryptoLive` (`@tevm/effect/voltaire`) |
| `CallEngine` / `ReplayRpc` / `ReplayMeter` | Workers-safe async fork simulation and `callTracer` replay engine | `wasmCallEngine`, `callEngineFromFunction`, `ReplayRpcLayer`, `ReplayMeterLive`, `ReplayMeterNoop` (`@tevm/effect/replay`) |
| `NonceManager` | Fiber-safe concurrent monotonic nonce tracking | `NonceManagerLive` (`Semaphore` + `Ref`) |
| `Predeploys` | Declarative Layer-composed contract predeployment | `makePredeploysLayer`, `withPredeploy`, `withPredeploys`, `installPredeploys`, `TransportWithPredeploys` |
| `LightClient` | Proof-backed, consensus-anchored ZEVM light client | `LightClientLive` + reactive `syncStream`, plus `getLightSyncStatus` |
| `SubscriptionManager` | Platform-agnostic `eth_subscribe` / `eth_unsubscribe` multiplexer | `SubscriptionManagerLive` (`PubSub` + `Stream` + scoped fibers) |
| Ambient `Context.Reference` | Effect 4 zero-plumbing config | `RpcTimeout`, `RpcTracing`, `BlockPollInterval`, `DefaultGasLimit` (`withRpcTimeout`, `withRpcTracing`, `withBlockPollInterval`, `withDefaultGasLimit`) |

For overloaded functions, `AbiCodecZevm` and `VoltaireAbiCodecLive` match a bare name
by argument count. If several entries match, pass a canonical signature such as
`functionName: "pick(uint256)"`. Direct `decodeFunctionResult` calls need the
signature or a unique input count as the fourth argument. Contract reads and
simulations pass that count automatically.

The built-in `AbiCodecZevm` checks static words for `address`, `bytes32`, `bool` and unsigned integers
from `uint8` through `uint256` in steps of 8 bits. Use actual booleans and unsigned values within
the declared range. Missing event fields, extra topics or data, invalid padding and unsupported
types yield a typed `CodecError`. Unnamed event parameters use their zero-based positions.
Use the Voltaire codec for arrays, tuples and dynamic types.

Typed engine and HTTP requests require a JSON-RPC 2.0 response with the matching
numeric ID and exactly one result or error. A null result is valid. The engine and
Voltaire batch adapters return outcomes in request order, even when replies arrive
out of order. Missing, duplicate or unexpected responses fail the batch. Callers
remain responsible for method-specific result types. Raw `rpc` passes through
notification and response payloads without these checks.

Transaction requests accept a caller-signed EIP-7702 `authorizationList`.
The RPC actions preserve list order and convert numeric fields to hex quantities.
Support for executing these transactions depends on the selected backend.

`withTransportRateLimit` requires a positive safe integer for `maxRequests` and
a finite, positive `window`. Invalid settings fail layer construction with
`InvalidConfigError` before the transport dispatches any requests.

`withTransportCache()` stores up to 512 entries by default. Set `maxEntries: 0` to
disable caching. Hits preserve insertion order, so a full cache evicts the oldest fill.
A transaction or receipt needs both a block hash and block number
before it can be cached. Mutation requests and raw RPC clear the cache even when a reply is lost. Reads already in progress still return to their callers but cannot refill
the cleared cache. Use an uncached transport to track external reorganizations.

### Transport diagnostics

Use `withTransportHooks({ onComplete })` for payload-free timing. It runs once per completed
transport call, including the HTTP router's raw `rpc()` path. Use `operation` and `outcome` as
metric labels and `durationMs` as a measurement.

```ts
import { Effect, Layer } from "effect"
import { Transport, testTransport, withTransportHooks } from "@tevm/effect"

const observed = Layer.provide(
  withTransportHooks({ onComplete: summary => Effect.logInfo("tevm.rpc", summary) }),
  testTransport(() => Effect.succeed("0x1")),
)
const read = Effect.flatMap(Transport, t => t.request("eth_chainId"))
await Effect.runPromise(Effect.provide(read, observed))
```

Expect `operation: "request"`, `outcome: "success"` and a duration in milliseconds. A raw
batch or notification produces one `operation: "rpc"` summary. A returned JSON-RPC error
envelope counts as transport success on this raw path. A failed Effect counts as
`"failure"`. The original typed hooks (`onRequest`, `onResponse`, `onError`) still receive
application data. Keep those payloads out of logs.

`withTransportLogging` uses the fixed span and debug names `tevm.rpc.request` and
`tevm.rpc.raw`. Migrate dashboards from method-specific spans to these names and the
`tevm.outcome` span attribute. `HttpTransport` disables the default HTTP client span
and its trace propagation because URLs and headers can contain credentials.

HTTP failures expose fixed messages and retain the status code when available. The HTTP
router maps failed transport Effects to `Internal error` with a numeric code (default
`-32603`). Valid JSON-RPC replies still carry peer-supplied messages and revert data.
For `zevm_revert`, `anvil_revert` and `evm_revert`, the word “revert” in a snapshot
diagnostic does not imply execution failure. Code 3 still maps to `ExecutionRevertedError`.
An unrecognized snapshot error retains its original code and data in `JsonRpcInternalError`.
Treat them as sensitive.

## ZEVM Full-Client (`flat_lsm`) Storage Options

`NativeNodeConfig` (exported from `@tevm/effect`) exposes ZEVM's persistent full-client options, and `ZevmBackendNode` (`@tevm/effect/platform/node`) forwards every set field to `@evmts/zevm`'s `NativeNode` constructor inside an Effect `Scope`:

| `NativeNodeConfig` field | `@evmts/zevm` wire key | Type | Purpose |
| --- | --- | --- | --- |
| `chainId` | `chain_id` | `number` | Chain ID (defaults to ZEVM's default when omitted) |
| `hardfork` | `hardfork` | `string` | Hardfork name (`frontier`..`osaka`) |
| `datadir` | `datadir` | `string` | Persistent on-disk data directory |
| `storageEngine` | `storage_engine` | `StorageEngine` (`"flat_lsm" \| "legacy_disk"`) | On-disk storage backend |
| `cacheMb` | `cache_mb` | `number` | Storage cache budget in MiB |
| `historyRetention` | `history_retention` | `number` | Number of historical blocks retained |
| `era1Dir` | `era1_dir` | `string` | Directory containing Era1 pre-merge history archives |
| `genesisAllocPath` | `genesis_alloc_path` | `string` | Path to a JSON genesis allocation file |
| `allowEngineMethods` | `allow_engine_methods` | `boolean` | Enable `engine_*` consensus JSON-RPC methods on the node |

`EvmLive` creates its node with `{ chainId, hardfork }` from `Common`. To open a persistent `flat_lsm` full client, call `ZevmBackend.createNode(config)` inside a `Scope` (or wrap `ZevmBackendNode` in a custom Layer). When none of the full-client fields are specified, `ZevmBackendNode` automatically falls back to `{ chain_id }` only for the `ZEVM_INIT_FAILED` configuration error from `@evmts/zevm@0.1.0`, which rejects the `hardfork` key. Later versions propagate constructor errors without dropping the requested fork. Passing any full-client option forwards the full config directly and requires a `flat_lsm`-capable `@evmts/zevm` build (fails with `ZevmBindingError` otherwise).

`ZevmBackendWasm` forwards the chain ID and hardfork from `EvmLive` to the reactor.
Direct calls to `createNode` can omit `hardfork` to use the reactor's default.
The WebAssembly backend rejects any full-client option with `ZevmBindingError`
before instantiation, including explicit `0` or `false` values. Omit those
options on WebAssembly or use `ZevmBackendNode`.

```ts
import { Effect } from "effect"
import { ZevmBackend, type NativeNodeConfig } from "@tevm/effect"
import { ZevmBackendNode } from "@tevm/effect/platform/node"

const config: NativeNodeConfig = {
  chainId: 1,
  hardfork: "osaka",
  datadir: "./.zevm-data",
  storageEngine: "flat_lsm",
  cacheMb: 512,
  historyRetention: 128,
  allowEngineMethods: true,
}

const program = Effect.scoped(
  Effect.gen(function* () {
    const backend = yield* ZevmBackend
    const node = yield* backend.createNode(config)
    return yield* node.rpc(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }))
  }),
).pipe(
  Effect.catchTag("ZevmBindingError", (err) =>
    Effect.logError(`Failed to initialize ZEVM node: ${err.reason}`),
  ),
  Effect.provide(ZevmBackendNode()),
)
```

## Effect Streams

Provide `withBlockPollInterval("25 millis")` when running a stream or starting
a subscription to set the polling interval. An explicit `pollInterval` takes
precedence. Without either override, block and log streams poll every 100 ms.
`Evm.watchBlocks` and new-head and log subscriptions poll every 50 ms.

- `blockStream` — historical backfill and live watching (`TestClock`-friendly, backpressure-aware).
  If the provider reports a height but returns `null` for its block, both `blockStream` and
  `Evm.watchBlocks` wait for the next poll and retry that height before delivering later blocks.
  A permanently unavailable height can stall even a bounded backfill. Use a timeout or interrupt
  the consuming fiber to stop waiting. RPC failures still propagate.
- `transactionStream` — flat stream of `TransactionObject` values across blocks
- `logStream` — chunked historical backfill and live watching
- `contractEventStream` — decoded event stream via injected `AbiCodec`
- `receiptStream` — concurrent receipt resolution
- `accountBalanceStream` — reads the balance at each emitted block number and skips consecutive equal balances
- `stateAccountStream` — stream over all accounts in `zevm_dumpState`
- `Evm.events` provides live diagnostics. Each typed request publishes a response
  or failure on completion. Dispatch failures appear as internal errors in the
  stream while callers receive the original error. The buffer holds 256 events.
  A slow observer loses the oldest entries, so it can miss either end of a pair.
  Use `blockStream` with an explicit starting block for complete block history.
- `SubscriptionManager.notifications` delivers live subscription updates.
  Subscriptions start the first head read before returning the ID. If the provider
  is slow, callers can still cancel while that first request is in flight.
  A failed poll ends only the affected subscription. Its ID disappears from `activeIds()`
  and `unsubscribe` then returns false. Subscribe again to resume watching with a fresh ID.

Both `getContractEvents` and `contractEventStream` skip logs without a matching
event signature. Hashing failures and invalid matching data fail the query or
stream. Custom codecs should set `unmatchedEvent: true` on `CodecError` only for
a nonmatching signature.

## Scoped Mutations, Contracts & Typed Errors

- **File checkpoints** use a temporary directory under the storage root. `StateStorageFileSystem`
  renames a complete replacement into place so a failed write preserves the prior checkpoint.
- **`withSnapshot(effect)`**: Attempts rollback on success, failure or interruption. If rollback fails after success, the caller receives a `TransportError`. If the body failed, its original error takes precedence.
- **`withImpersonation(address, effect)`** & **`SignerImpersonated(address)`**: Overlapping scopes for one address on the same `Transport` share impersonation until the last scope exits.
- **Numeric quantities** in account mutations and `getBlockByNumber` must be non-negative bigints or safe integers. Invalid numbers fail locally with `TransportError` code `-32602`.
- **Bound Contracts**: `bindContract({ address, abi })` returns `{ read, write, events }` as Effects over `Transport | AbiCodec`.
- **Typed Error Hierarchy**: Every expected failure maps to a tagged error in `TevmError` (`ZevmBindingError`, `NodeClosedError`, `InvalidConfigError`, `TransportError`, `StorageError`, `CodecError`, `SnapshotNotFoundError`, `TransactionNotFoundError`, `BlockNotFoundError`, `ReceiptTimeoutError`, and `RpcError` variants such as `ExecutionRevertedError`, `ModeUnsupportedError`, `LightNotReadyError`, `ProofVerificationError`, `MalformedUpstreamProofError`, and `GasCapExceededError`).
- **Revert Decoding**: `decodeRevertReason` + `formatRevertReason` (`ErrorString`, `Panic`, ABI `Custom`, `Raw`) powered by `@tevm/voltaire`.
- **Platform-Agnostic HTTP JSON-RPC Server**: `makeJsonRpcHttpRouter` (`effect/http`) testable without a socket via `HttpRouter.toHttpEffect`, plus `serveJsonRpcNode` in `@tevm/effect/platform/node`.
- **ZEVM RPC Coverage**: `eth_*`, `zevm_*` (state, mining, snapshots, impersonation, time, fork, txpool, metadata), `debug_*`, `engine_*` (`forkchoiceUpdated` V1–V4, `newPayload` V1–V5, `getPayload` V1–V6, `getBlobs` V1–V3, `getPayloadBodies` V1–V2), and `zevm_lightSyncStatus`.

## WebAssembly & OP Stack Fork Replay (`@tevm/effect/platform/wasm`, `@tevm/effect/replay`)

- **`ZevmBackendWasm({ module | bytes | url })`** (`@tevm/effect/platform/wasm`) — WebAssembly `ZevmBackend` Layer backed by `@evmts/zevm`'s browser/WASI reactor with zero `node:*` imports (accepts a precompiled `WebAssembly.Module` on Cloudflare Workers, raw bytes, or a fetchable URL).
- **`forkSimulate` & `forkTraceTransaction`** (`@tevm/effect/replay`) — async, Workers-safe fork simulation and `callTracer` transaction replay with lazy RPC state hydration, OP Stack `0x7e` deposit transaction support, and bundled `@tevm/effect/zevm-call.wasm` engine (`wasmCallEngine(WasmSource.Module | WasmSource.Bytes | WasmSource.Url)`).
  - The built-in `CallEngine` layers reject malformed byte strings and incorrect address or hash widths with `InvalidReplayInput`. The low-level `encodeCallRequest` serializer expects validated inputs.
  - `ReplayRpc` clients should return full transaction objects for `eth_getBlockByNumber(height, true)`. Malformed entries, account replies or storage values fail with `StateForkError`. Header-only requests can return transaction hashes. Numeric replies may use hex quantities, nonnegative bigints or nonnegative safe integers.
  - Both actions fail with `EngineFault` when a requested trace is missing or truncated. A complete trace may have zero steps. Call `forkSimulate` without `trace: true` when you only need the execution result.
  - Reported `gasUsed` matches the receipt: it subtracts storage refunds up to the protocol cap and applies the EIP-7623 calldata floor from Prague on.
  - `forkSimulate` rejects gas below the intrinsic cost or the calldata floor with `InvalidReplayInput`. Both actions check header heights and replay checks `parentHash` when supplied. After number-based state reads, one final `eth_getBlockByNumber` checks that the state block still has its original hash. A mismatch fails with `StateForkError`.
- **OP Stack & Base Fork Schedules** (`@tevm/effect/replay`) — `BASE_MAINNET_REPLAY`, `BASE_SEPOLIA_REPLAY`, `ETH_MAINNET_REPLAY`, `chainConfigForId`, `replayRulesAt`, `isB20Address`, `isGuardedPrecompile`, `effectiveGasPrice`, `intrinsicGas`, `calldataFloorGas`, `transactionGasUsed`, `buildCallFrameTree`, and `decodeErrorStringRevert`.

## Voltaire & `voltaire-effect` v2 Integration (`@tevm/effect/voltaire`)

- `VoltaireAbiCodecLive` — drop-in `AbiCodec` Layer powered by `@tevm/voltaire` (full dynamic Solidity ABI + local Keccak-256).
- `VoltaireAbiCodec(adapter)` — custom adapter Layer for `voltaire-effect` v2 codecs.
- `toVoltaireTransport()` — matches `voltaire-effect` v2's `Transport` contract (`request` + `requestBatch`).
- `toEip1193Provider()` — plugs directly into `voltaire-effect` v2's `CustomTransport(provider)` so `voltaire-effect` actions execute against in-process ZEVM.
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

### In-memory testing backend

`ZevmBackendMemory` reserves transaction values and nonces per sender. The `pending`
transaction count stops at the first gap. Higher nonces wait for the missing transactions.
A queued transaction can be looked up by hash. Its block fields and receipt remain null until mining.
Mining rechecks balances and nonces before assigning receipt indexes. The test backend
reports synthetic gas and deducts only the transferred value.

Historical `eth_getBalance` uses per-address changes. Direct edits affect the current
head and become historical when the next block is mined. Reverting discards the
abandoned branch. Unknown heights return an error. Nonces, code and storage are
available at the current head. Requests for those fields at older heights return
an error. To backfill balances on a remote node, use a peer that retains the requested
historical state. State imports validate every account before replacing live state.

Snapshots capture pending transactions, accounts, history, mining mode and block settings.
Reset restores the original chain ID and funded genesis, clears pending work and history,
and invalidates snapshot IDs. Fork metadata follows the reset arguments. Log queries
support inclusive ranges or a block hash, address lists and positional topic alternatives.

## Development

```bash
pnpm install
pnpm run build
pnpm run typecheck
pnpm run lint
pnpm run format:check
pnpm test
pnpm run test:fuzz
pnpm run formal
node --test scripts/memory.test.mjs
node scripts/check-package-exports.mjs
```

### Formal Verification (Lean 4)

[`verify/lean/TevmEffectFormal.lean`](./verify/lean/TevmEffectFormal.lean) mechanically proves (Lean 4 `v4.35.0`, `-DwarningAsError=true`, zero `sorry`, zero custom axioms):

- `ZevmBackendMemory` snapshot/revert stack discipline (exact state restoration, self- and newer-snapshot invalidation `sid' ≥ sid`, preservation of older nested snapshots, unknown-ID no-op, and `withSnapshot` resource safety across success/failure/interruption).
- EIP-1559 `effectiveGasPrice` upper bound (`effectiveGasPrice ≤ maxFeePerGas`), base-fee floor, priority-tip cap, exact Yellow Paper `min(maxFeePerGas, baseFee + maxPriorityFeePerGas)` equivalence, and monotonicity.
- Transaction `intrinsicGas` lower bounds (`≥ 21,000` call, `≥ 53,000` create).

```bash
pnpm run formal
```

### Fuzz Testing

High-iteration `@effect/vitest` property and state-machine fuzzing (`src/testing/fuzz.test.vibe` and `src/services/properties.test.vibe`) exercises randomized snapshot/revert action sequences against a reference model, EIP-1559 gas pricing invariants, intrinsic gas monotonicity, total hex parsing, and ML-DSA-44 1-bit tamper rejection:

```bash
pnpm run test:fuzz
```

### Benchmarks

[`bench/run.ts`](./bench/run.ts) measures warmup-stabilized p50/p95/p99 latency and ops/sec across memory backend RPC calls, snapshot/mutate/revert roundtrips, EIP-1559 `effectiveGasPrice` throughput, and post-quantum FIPS-204 ML-DSA-44 sign/verify throughput:

```bash
pnpm run build && pnpm run bench
pnpm run bench -- --smoke
```

The transport benchmarks cover repeated cache hits, a cold fill of 512 keys,
4,096 reads cycling over 513 keys in a 512-entry cache, and 4,096 permitted
requests in one rate-limit window. Each fill, churn, or burst sample starts
with a fresh layer and checks every result and the upstream call count.
Reported microseconds per request include the layer setup amortized over
the batch. The burst measures admission without sleeping.

### Contributor CI & Native Interop

The default tests use the installed `@tevm/voltaire` and native `@evmts/zevm`
packages. Set `ZEVM_MODULE_PATH` to run against a local native module instead.
The adapter test encodes a contract call, sends it through the
EIP-1193 provider and decodes the returned value. No sibling checkout is required.

The separate live `voltaire-effect` v2 test uses a historical package that is
absent from current `evmts/voltaire` main. To run it, set `VOLTAIRE_EFFECT_PATH`
to the built `dist/index.js` from the revision listed below. The test also checks
`../voltaire/packages/voltaire-effect/dist/index.js` for that build. Without either
file, `pnpm test` skips the live cross-repository case.

For repository maintenance and cached incremental CI (not required at runtime by consumers), this repo uses **[Smithers](https://smithers.sh)** (`PACKAGE.ts` + `.smithers/WORKSPACE.ts`):

```bash
pnpm exec smthrs ci '//...'
pnpm exec smthrs run //:test-native
```

### Verification and safety gates

| Gate | Reproduce from the repository root | What fails the gate |
| --- | --- | --- |
| Lean | `pnpm run formal` | Snapshot, fee, Layer dependency, typed error or close-count model fails to compile |
| SMT | `python3 verify/smt/run_smt_suite.py --check` | Source or proof drift, inconsistent assumptions, solver uncertainty or counterexample |
| [Safety review](./SAFETY.md) | `python3 scripts/check-safety-audit.py` | Missing, changed or removed production modules |
| Differential state | `pnpm run build && node verify/state.mjs` | Wrong balance, snapshot ID, revert result or error tag at any step |
| Benchmarks | `pnpm run bench -- --smoke` after build | RPC, rollback, fee or signature verification mismatch |

The state campaign accepts a positive integer `STATE_STEPS`. The RPC benchmark
alternates sample order between a fresh Layer scope and a reused one in the same
process. Timings include correctness checks. IQR describes the middle half of
sample costs alongside median, p95 and p99. Proofs describe abstract models.
Source pins require review whenever the implementation or SMT model changes.

A four-vCPU Cloudflare smoke run verified 26 theorems in 2 modules, 3 SMT
models with 5 production source pins, 47 audit entries, 4,096 state transitions
and 6 benchmark workloads. The 3-call RPC median was 301.23 µs with a reused
scope and 774.42 µs with a fresh scope. These measurements are observations,
not performance thresholds. Live interop used the historical
`packages/voltaire-effect` from `evmts/voltaire` at
`9c53e4616ca6ed8a1c9bbee8ec1ce69a2a18e509` via `VOLTAIRE_EFFECT_PATH`.

## Checking the documented behavior

The skill tests run the packaged examples against the build, compare their output with the expected lines
and resolve the documented exports. The memory tests send serialized JSON-RPC requests and check that
two deployments with automining off reserve distinct nonces and addresses.

After building, run `node --test scripts/skill.test.mjs scripts/memory.test.mjs` from the repository root.

See [skill.test.mjs](scripts/skill.test.mjs) and [memory.test.mjs](scripts/memory.test.mjs).
Update this page in the same change as a [linked test](.smithers/doc-tests.json).
