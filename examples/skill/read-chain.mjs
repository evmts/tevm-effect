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
