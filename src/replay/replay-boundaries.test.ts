import { Effect, Layer } from "effect"
import { describe, expect, it } from "vitest"
import {
  type CallDoneOutcome,
  CallEngine,
  callEngineFromFunction,
  type CallOutcome,
  type CallRequestInput,
  type CallState,
  type CallTraceData,
  forkSimulate,
  forkTraceTransaction,
  ReplayMeterNoop,
  ReplayRpcLayer,
} from "./index.vibe"

const from = "0x" + "11".repeat(20)
const to = "0x" + "ab".repeat(20)
const hash = "0x" + "aa".repeat(32)
const info = { name: "fixture", abiVersion: 1, features: 0 }
const state: CallState = { accounts: [], storage: [], codes: [], blockHashes: [] }
const call: CallRequestInput = {
  kind: "call",
  caller: from,
  to,
  gas: 100000n,
  value: 0n,
  input: "0x",
  salt: 0n,
  accessList: [],
  trace: undefined,
  env: {
    hardfork: "london",
    p256Verify: false,
    b20: 0,
    chainId: 1n,
    blockNumber: 10n,
    timestamp: 0n,
    blockGasLimit: 30000000n,
    coinbase: to,
    prevRandao: hash,
    baseFee: 0n,
    blobBaseFee: 1n,
    origin: from,
    gasPrice: 0n,
    blobHashes: [],
  },
}

function done(trace?: CallTraceData): CallDoneOutcome {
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
    trace,
  }
}

const tx = { hash, from, to, gas: "0x10000", input: "0x" }

function fixture(execute: (state: CallState) => CallOutcome, transactions = [tx], storageRead?: () => void) {
  const rpc = ReplayRpcLayer({
    request<T>(method: string, params?: ReadonlyArray<unknown>) {
      if (method === "eth_getStorageAt") storageRead?.()
      const responses: Record<string, unknown> = {
        eth_chainId: "0x2105",
        eth_getBlockByNumber: { hash, number: params?.[0], timestamp: "0x6af4955b", transactions },
        eth_getCode: "0x",
        eth_getBalance: "0x100000",
      }
      return Effect.succeed((responses[method] ?? "0x0") as T)
    },
  })
  const engine = Layer.succeed(CallEngine, {
    info,
    execute: (_call, current) => Effect.sync(() => execute(current)),
  })
  return Layer.mergeAll(engine, rpc, ReplayMeterNoop)
}

describe("replay request validation", () => {
  it("rejects invalid data and address widths before any ABI call", async () => {
    let executions = 0
    const engine = callEngineFromFunction(info, () => {
      executions++
      return new Uint8Array()
    })
    const cases: Array<[Partial<CallRequestInput>, Partial<CallState>, string]> = [
      [{ input: "0xabc" }, {}, "input"],
      [{ input: "0Xgg" }, {}, "input"],
      [{ caller: "0x" }, {}, "caller"],
      [{ to: to + "11" }, {}, "to"],
      [{ env: { ...call.env, blobHashes: [to] } }, {}, "env.blobHashes"],
      [{ accessList: [{ address: "0xaa", storageKeys: [] }] }, {}, "accessList.address"],
      [{}, { codes: [{ hash, code: "0x60zz" }] }, "state.codes.code"],
      [{}, { blockHashes: [{ number: 1n, hash: "0x00" }] }, "state.blockHashes.hash"],
    ]
    const program = Effect.gen(function* () {
      const service = yield* CallEngine
      for (const [input, prestate, field] of cases) {
        const fail = yield* Effect.flip(service.execute({ ...call, ...input }, { ...state, ...prestate }))
        expect(fail).toMatchObject({ _tag: "InvalidReplayInput", field })
      }
      expect(executions).toBe(0)
      for (const input of ["0x", "0Xff", "Aabb"]) {
        const fail = yield* Effect.flip(service.execute({ ...call, input }, state))
        expect(fail._tag).toBe("MalformedResponse")
      }
      expect(executions).toBe(3)
    })
    await Effect.runPromise(Effect.provide(program, engine))
  })

  it("rejects malformed simulation and upstream transaction input before running a custom engine", async () => {
    let executions = 0
    const stack = fixture(() => {
      executions++
      return done()
    }, [{ ...tx, input: "0xabg0" }])
    const program = Effect.gen(function* () {
      for (const params of [{ data: "0xa" }, { data: "gg" }, { from: "0x11" }, { to: to + "00" }]) {
        const err = yield* Effect.flip(forkSimulate({ blockNumber: 10n, ...params }))
        expect(err._tag).toBe("InvalidReplayInput")
      }
      const err = yield* Effect.flip(forkTraceTransaction(hash, 10n))
      expect(err).toMatchObject({ _tag: "InvalidReplayInput", field: "input" })
      expect(executions).toBe(0)
    })
    await Effect.runPromise(Effect.provide(program, stack))
  })
})

describe("account storage lifetimes", () => {
  for (const deleted of [true, false]) {
    it("drops old slots when an account is " + (deleted ? "deleted" : "recreated"), async () => {
      const steps: CallState[] = []
      let reads = 0
      const transactions = ["11", "22", "aa"].map((byte) => ({ ...tx, hash: "0x" + byte.repeat(32) }))
      const old = { address: to, slot: 1n, value: 5n }
      const fresh = { address: to, slot: 2n, value: 6n }
      const other = { address: from, slot: 1n, value: 7n }
      const stack = fixture((current) => {
        steps.push(current)
        const outcome = done({ truncated: false, steps: [] })
        if (steps.length === 1) return { ...outcome, stateDiff: { ...outcome.stateDiff, storage: [old, other] } }
        if (steps.length === 3) {
          return { _tag: "Missing", storageSlots: [old], accounts: [], codeHashes: [], blockHashes: [] }
        }
        if (steps.length === 4) return outcome
        const reset = {
          address: to.toUpperCase(),
          nonce: 0n,
          balance: 0n,
          codeHash: hash,
          created: !deleted,
          deleted,
          codeChanged: true,
        }
        return { ...outcome, stateDiff: { accounts: [reset], storage: [fresh], codes: [] } }
      }, transactions, () => {
        reads++
      })
      await Effect.runPromise(Effect.provide(forkTraceTransaction(hash, 10n), stack))
      expect(steps).toHaveLength(4)
      expect(steps[1]?.storage).toEqual([old, other])
      expect(steps[2]?.storage).toEqual(deleted ? [other] : [other, fresh])
      expect(steps[2]?.accounts.find((a) => a.address === to)?.storageComplete).toBe(true)
      expect(steps[3]?.storage).toEqual(steps[2]?.storage)
      expect(reads).toBe(0)
    })
  }
})

describe("requested traces", () => {
  for (const problem of ["missing", "truncated"]) {
    it("reports a " + problem + " trace instead of a partial frame", async () => {
      const stack = fixture(() => done(problem === "missing" ? undefined : { truncated: true, steps: [] }))
      const program = Effect.gen(function* () {
        const a = yield* Effect.flip(forkSimulate({ blockNumber: 10n, to, trace: true }))
        const b = yield* Effect.flip(forkTraceTransaction(hash, 10n))
        for (const err of [a, b]) {
          expect(err).toMatchObject({ _tag: "EngineFault", reason: expect.stringContaining(problem) })
        }
        expect((yield* forkSimulate({ blockNumber: 10n, to })).trace).toBeUndefined()
      })
      await Effect.runPromise(Effect.provide(program, stack))
    })
  }

  it("allows a complete empty trace for an account with no code", async () => {
    const stack = fixture(() => done({ truncated: false, steps: [] }))
    const program = Effect.gen(function* () {
      expect((yield* forkSimulate({ blockNumber: 10n, to, trace: true })).trace?.to).toBe(to)
      expect((yield* forkTraceTransaction(hash, 10n)).frame.to).toBe(to)
    })
    await Effect.runPromise(Effect.provide(program, stack))
  })
})
