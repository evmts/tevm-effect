import { Effect, Layer } from "effect"
import { describe, expect, it } from "vitest"
import {
  CallEngine,
  type CallOutcome,
  forkSimulate,
  forkTraceTransaction,
  ReplayMeterNoop,
  ReplayRpcLayer,
} from "./index.vibe"

const from = "0x" + "11".repeat(20)
const to = "0x" + "22".repeat(20)
const hash = "0x" + "aa".repeat(32)
const parentHash = "0x" + "bb".repeat(32)
const tx = { hash, from, to, input: "0x", gas: "0x10000", value: "0x0" }
const predecessor = { ...tx, hash: "0x" + "cc".repeat(32) }

function fixture(overrides: Record<string, unknown> = {}, transactions: readonly unknown[] = [tx]) {
  const calls: number[] = []
  const requests: string[] = []
  const engine = Layer.succeed(CallEngine, {
    info: { name: "fixture", abiVersion: 1, features: 0 },
    execute: (_call, state) => Effect.sync((): CallOutcome => {
      calls.push(state.storage.length)
      if ("eth_getStorageAt" in overrides && state.storage.length === 0) {
        return {
          _tag: "Missing",
          storageSlots: [{ address: to, slot: 0n }],
          accounts: [],
          codeHashes: [],
          blockHashes: [],
        }
      }
      return {
        _tag: "Done",
        status: "success",
        haltReason: "none",
        gasUsed: 0n,
        gasRefund: 0n,
        output: "0x",
        createdAddress: undefined,
        logs: [],
        stateDiff: { accounts: [], storage: [], codes: [] },
        accessed: { addresses: [], slots: [] },
        trace: { truncated: false, steps: [] },
      }
    }),
  })
  const rpc = ReplayRpcLayer({
    request<T>(method: string, params?: ReadonlyArray<unknown>) {
      requests.push(method)
      const number = params?.[0]
      const block = { number, hash: number === "0x9" ? parentHash : hash, parentHash, timestamp: "0x6af4955b" }
      const values: Record<string, unknown> = {
        eth_chainId: "0x2105",
        eth_getBlockByNumber: { ...block, transactions: params?.[1] ? transactions : [hash] },
        eth_getCode: "0x",
        eth_getBalance: "0x100000",
        eth_getTransactionCount: "0x0",
        ...overrides,
      }
      return Effect.succeed(values[method] as T)
    },
  })
  return { stack: Layer.mergeAll(engine, rpc, ReplayMeterNoop), calls, requests }
}

describe("upstream replay data", () => {
  it("rejects malformed full transactions before executing even a valid predecessor", async () => {
    for (const bad of [
      null,
      hash,
      { from },
      { hash },
      { ...tx, hash: "0xzz" },
      { ...tx, gas: "0x123z" },
      { ...tx, value: -1 },
      { ...tx, type: "0xgg" },
      { ...tx, input: 42 },
      { ...tx, accessList: [{}] },
      { ...tx, accessList: [{ address: to, storageKeys: ["0x1g"] }] },
      { ...tx, blobVersionedHashes: ["0x00"] },
    ]) {
      const { stack, calls, requests } = fixture({}, [predecessor, bad, tx])
      const action = Effect.flip(forkTraceTransaction(hash, 10n))
      const error = await Effect.runPromise(Effect.provide(action, stack))
      expect(error._tag).toBe("StateForkError")
      expect(calls).toEqual([])
      expect(requests).not.toContain("eth_getBalance")
    }
  })

  it("does not turn malformed account replies into empty accounts", async () => {
    for (const bad of [
      { eth_getBalance: null },
      { eth_getBalance: "0xfg" },
      { eth_getBalance: 1n << 256n },
      { eth_getBalance: Number.MAX_SAFE_INTEGER + 1 },
      { eth_getTransactionCount: -1n },
      { eth_getTransactionCount: 1n << 64n },
      { eth_getTransactionCount: "0x" },
      { eth_getCode: false },
      { eth_getCode: "0xf" },
      { eth_getCode: "0xffgg" },
    ]) {
      const { stack, calls } = fixture(bad)
      const action = Effect.flip(forkSimulate({ blockNumber: 10n, from, to }))
      const error = await Effect.runPromise(Effect.provide(action, stack))
      expect(error._tag).toBe("StateForkError")
      expect(calls).toEqual([])
    }
  })

  it("does not hydrate a missing slot with an invalid value", async () => {
    const { stack, calls } = fixture({ eth_getStorageAt: "0x1z" })
    const action = Effect.flip(forkSimulate({ blockNumber: 10n, from, to }))
    const error = await Effect.runPromise(Effect.provide(action, stack))
    expect(error._tag).toBe("StateForkError")
    expect(calls).toEqual([0])
  })

  it("accepts hash-only headers, full transactions and numeric quantities from injected clients", async () => {
    const { stack, calls } = fixture({ eth_getBalance: 123n, eth_getTransactionCount: 0, eth_getStorageAt: "0x0" })
    const result = await Effect.runPromise(Effect.provide(forkTraceTransaction(hash, 10n), stack))
    expect(result.frame.to).toBe(to)
    expect(calls).toEqual([0, 1])
  })

  it("accepts access lists, blob hashes, nullable fee fields and padded storage", async () => {
    const payload = {
      ...tx,
      type: "0x3",
      gasPrice: null,
      maxFeePerGas: 200n,
      maxPriorityFeePerGas: 10,
      nonce: "0x0",
      accessList: [{ address: to, storageKeys: [hash] }],
      blobVersionedHashes: ["0x01" + "55".repeat(31)],
    }
    const { stack, calls } = fixture({ eth_getStorageAt: "0x" + "00".repeat(32) }, [payload])
    const result = await Effect.runPromise(Effect.provide(forkTraceTransaction(hash, 10n), stack))
    expect(result.frame.to).toBe(to)
    expect(calls).toEqual([0, 1])
  })

  it("checks calldata throughout the replay prefix before the first execution", async () => {
    const { stack, calls } = fixture({}, [predecessor, { ...tx, input: "0x0" }])
    const action = Effect.flip(forkTraceTransaction(hash, 10n))
    const error = await Effect.runPromise(Effect.provide(action, stack))
    expect(error).toMatchObject({ _tag: "InvalidReplayInput", field: "input" })
    expect(calls).toEqual([])
  })
})
