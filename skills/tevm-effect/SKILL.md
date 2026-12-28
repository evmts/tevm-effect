---
name: tevm-effect
description: Use when writing Effect 4 or VibeLang code against @tevm/effect 2.x from evmts/tevm-effect - composing the Common, ZevmBackend and TevmCoreLive Layers, calling eth_* and tevm_* actions, testing against the in-memory backend, or using the replay fee and fork helpers. Start here to tell the 2.x checkout from the older 1.x package.
---

# @tevm/effect 2.x

`@tevm/effect` is an Ethereum execution node written as Effect 4 services. You pick a chain (`Common`) and an engine (`ZevmBackend`), provide them to `TevmCoreLive`, and call actions such as `getBalance` that return Effects.

## Step 0: check which package you have

The 2.x series is published from this repository. Version 1.x comes from the older monorepo.

| | npm `@tevm/effect` 1.x | this repository, 2.0.1 |
| --- | --- | --- |
| Source | `evmts/tevm-monorepo`, `packages/effect` | `evmts/tevm-effect` |
| Example version | `1.0.0-next.148` | `2.0.0` |
| Effect | `effect` 3.18.1 | `effect` 4.2.1 |
| Root exports | `createRequireEffect`, `parseJson`, `resolveAsync`, `fileExists` and six more | services, Layers, actions and streams |
| `@tevm/effect/testing` and the other subpaths | `ERR_PACKAGE_PATH_NOT_EXPORTED` | exported |

Run `npm view @tevm/effect version` first. To use this exact checkout before publication, build and install the packed tarball.

```bash
# in a clone of evmts/tevm-effect
pnpm install --frozen-lockfile
pnpm run build
npm pack --ignore-scripts

# in your project
npm install ../tevm-effect/tevm-effect-2.0.1.tgz effect@4.2.1
```

Inside the clone, files import `@tevm/effect` by name after `pnpm run build`. The two examples below are files in `examples/skill/` and run that way: `node examples/skill/read-chain.mjs`.

## Entry points

| Import | Gives you | Also install |
| --- | --- | --- |
| `@tevm/effect` | `Common` Layers, `TevmCoreLive`, `eth_*`, `tevm_*`, `debug_*` and `engine_*` actions, streams, HTTP router. No `node:*` imports. | |
| `@tevm/effect/testing` | `ZevmBackendMemory`, `DEFAULT_DEV_ACCOUNTS` | |
| `@tevm/effect/platform/node` | `ZevmBackendNode`, `serveJsonRpcNode` | `@evmts/zevm` for `ZevmBackendNode`; `@effect/platform-node` for `serveJsonRpcNode` (both loaded lazily) |
| `@tevm/effect/platform/wasm` | `ZevmBackendWasm({ module, bytes or url })` | nothing at import; you pass it a ZEVM WASM module |
| `@tevm/effect/replay` | `forkSimulate`, `forkTraceTransaction`, `ReplayKeccakLayer`, fork schedules, fee helpers | nothing at import; `@tevm/voltaire` is loaded lazily for bytecode hashing unless `ReplayKeccakLayer` is provided |
| `@tevm/effect/voltaire` | `VoltaireAbiCodecLive`, `SignerLocalVoltaire`, post-quantum services | `@tevm/voltaire` |
| `@tevm/effect/zevm-call.wasm` | the WASM call engine that `wasmCallEngine` loads | |

## Read chain state offline

`ZevmBackendMemory` is an in-memory engine in plain JavaScript. It needs no native binary and opens no connection.

```js
import { Effect, Layer } from "effect"
import { AnvilCommon, BaseCommon, getBalance, getBlockNumber, getChainId, TevmCoreLive } from "@tevm/effect"
import { DEFAULT_DEV_ACCOUNTS, ZevmBackendMemory } from "@tevm/effect/testing"

// TevmCoreLive needs a chain (Common) and an engine (ZevmBackend).
// ZevmBackendMemory is plain JavaScript: no native binary, no network.
const tevm = (common) => Layer.provideMerge(TevmCoreLive, Layer.merge(common, ZevmBackendMemory))

const program = Effect.gen(function*() {
  const chainId = yield* getChainId()
  const blockNumber = yield* getBlockNumber()
  const balance = yield* getBalance(DEFAULT_DEV_ACCOUNTS[0])
  return { chainId, blockNumber, balance }
})

const anvil = await Effect.runPromise(program.pipe(Effect.provide(tevm(AnvilCommon))))
console.log(anvil.chainId, anvil.blockNumber) // => 31337n 0n
console.log(anvil.balance) // => 10000000000000000000000n

// Swap one Layer to change the chain. The program does not change.
const base = await Effect.runPromise(program.pipe(Effect.provide(tevm(BaseCommon))))
console.log(base.chainId) // => 8453n
```

Every action needs the `Transport` service. `TevmCoreLive` supplies it, with `Evm`, `AbiCodec` and `StateStorage`, once you give it `Common` and `ZevmBackend`. The `Common` Layers are `TevmLocalCommon` (chain 900), `AnvilCommon` (31337), `MainnetCommon`, `SepoliaCommon`, `HoleskyCommon`, `HoodiCommon`, `OptimismCommon`, `BaseCommon` and `ArbitrumCommon`.

## Fee and fork rules without a node

These functions from `@tevm/effect/replay` are pure. `forkSimulate` and `forkTraceTransaction` in the same entry point read state from an RPC endpoint that you supply; the functions below do not.

```js
import { chainConfigForId, effectiveGasPrice, intrinsicGas, replayRulesAt } from "@tevm/effect/replay"

// Pure functions. They call no RPC endpoint and load no WASM engine.
const base = chainConfigForId(8453n)
console.log(base.name, base.isOpStack) // => Base true

// The fork rules for a block timestamp. 1720627201 is the Fjord activation on Base.
const rules = replayRulesAt(base, 1_720_627_201n)
console.log(rules.opFork, rules.evmFork) // => fjord cancun

// EIP-1559: min(maxFeePerGas, baseFee + maxPriorityFeePerGas).
console.log(effectiveGasPrice(10n, undefined, 30n, 2n)) // => 12n
console.log(effectiveGasPrice(10n, undefined, 11n, 2n)) // => 11n

// 21000, plus 16 for each non-zero calldata byte and 4 for each zero byte.
console.log(intrinsicGas(new Uint8Array([0, 1, 2, 0]), false, true, 0, 0, 0)) // => 21040n
```

## Rules

- Optional peers are loaded lazily: `@tevm/effect`, `@tevm/effect/testing`, `@tevm/effect/platform/wasm`, `@tevm/effect/platform/node`, and `@tevm/effect/replay` all import without optional peers installed. `@tevm/effect/platform/node` loads `@evmts/zevm` only when `ZevmBackendNode` is built and `@effect/platform-node` only when `serveJsonRpcNode` is built; `@tevm/effect/replay` loads `@tevm/voltaire` only when hashing contract bytecode without a custom `ReplayKeccakLayer`. Only `@tevm/effect/voltaire` imports `@tevm/voltaire` eagerly at load.
- `ZevmBackendMemory` is a test double. It returns `0n` for the balance of a malformed address such as `"0x1234"`, and its block hashes are not Keccak-256 hashes. Check hashes, gas and execution against `ZevmBackendNode` or `ZevmBackendWasm`.
- Expected failures arrive in the Effect error channel as tagged errors: `TransportError`, `CodecError` and the rest of `TevmError`. Handle them with `Effect.catchTag`.
- Build the Layer once and provide it once. Each `Effect.provide` of `TevmCoreLive` builds a new engine: a balance set under one `provide` reads `0n` under the next.
- The repository is written in VibeLang (`.vibe`). The compiled output in `dist/` is standard ESM with `.d.ts` files, so TypeScript and JavaScript projects use it without VibeLang.

## No MCP server

This repository ships no MCP server, and the library needs none. For questions the skill does not answer, read the [README](https://github.com/evmts/tevm-effect#readme) and the `.d.ts` files in `dist/`.

## Checking the documented behavior

The skill tests run the packaged examples against the build, compare their output with the expected lines
and resolve the documented exports. The memory tests send serialized JSON-RPC requests and check that
two deployments with automining off reserve distinct nonces and addresses.

After building, run `node --test scripts/skill.test.mjs scripts/memory.test.mjs` from the repository root.

See [skill.test.mjs](https://github.com/evmts/tevm-effect/blob/main/scripts/skill.test.mjs) and [memory.test.mjs](https://github.com/evmts/tevm-effect/blob/main/scripts/memory.test.mjs).
Update this page in the same change as a [linked test](https://github.com/evmts/tevm-effect/blob/main/.smithers/doc-tests.json).
