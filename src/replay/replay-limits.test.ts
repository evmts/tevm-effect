import { readFileSync } from "node:fs"
import { Effect, Layer } from "effect"
import { describe, expect, it } from "vitest"
import {
  forkSimulate,
  forkTraceTransaction,
  ReplayMeterNoop,
  ReplayRpcLayer,
  wasmCallEngine,
  WasmSource,
} from "./index.vibe"

const bytes = new Uint8Array(readFileSync(new URL("../../wasm/zevm-call.wasm", import.meta.url)))
const engine = wasmCallEngine(WasmSource.Bytes({ bytes }))
const from = "0x" + "11".repeat(20)
const to = "0x" + "22".repeat(20)
const target = "0x" + "cc".repeat(32)
const parentHash = "0x" + "09".repeat(32)
const childHash = "0x" + "ab".repeat(32)

function fixture(patch: (height: string, reads: number) => Record<string, unknown> = () => ({})) {
  const reads = new Map<string, number>()
  const stateRequests: string[] = []
  const rpc = ReplayRpcLayer({
    request<T>(method: string, params?: ReadonlyArray<unknown>) {
      if (method === "eth_chainId") return Effect.succeed("0x2105" as T)
      if (method === "eth_getBlockByNumber") {
        const number = String(params?.[0])
        const count = reads.get(number) ?? 0
        reads.set(number, count + 1)
        return Effect.succeed({
          number,
          hash: number === "0x9" ? parentHash : childHash,
          parentHash,
          timestamp: "0x6af4955b",
          transactions: params?.[1] ? [{ hash: target, from, to, input: "0x", gas: "0x10000" }] : [],
          ...patch(number, count),
        } as T)
      }
      stateRequests.push(method)
      return Effect.succeed((method === "eth_getCode" ? "0x" : "0x0") as T)
    },
  })
  return { stack: Layer.mergeAll(engine, rpc, ReplayMeterNoop), stateRequests, reads }
}

describe("intrinsic gas", () => {
  it("rejects underfunded calls and creation before hydrating an account", async () => {
    const { stack, stateRequests } = fixture()
    const program = Effect.gen(function* () {
      for (const params of [
        { to, gas: 20999n },
        { to, gas: 21019n, data: "0x00ff" },
        { to, gas: 21049n, data: "0x00ff" }, // covers the 21,020 intrinsic cost but not the EIP-7623 floor
        { gas: 52999n },
        { gas: 53017n, data: "0xff" },
      ]) {
        const failure = yield* Effect.flip(forkSimulate({ blockNumber: 10n, ...params }))
        expect(failure).toMatchObject({ _tag: "InvalidReplayInput", field: "gas" })
      }
    })
    await Effect.runPromise(Effect.provide(program, stack))
    expect(stateRequests).toEqual([])
  })

  it("allows exactly the calldata floor for calls to an empty account", async () => {
    const { stack, reads } = fixture()
    const call = forkSimulate({ blockNumber: 10n, from, to, gas: 21050n, data: "0x00ff" })
    const result = await Effect.runPromise(Effect.provide(call, stack))
    expect(result.status).toBe("success")
    expect(result.gasUsed).toBe(21050n)
    expect(reads.get("0xa")).toBe(2)
  })
})

describe("replay block consistency", () => {
  it("rejects mismatched heights and parent links before hydrating state", async () => {
    for (const [height, patch] of [
      ["0x9", { number: "0x8" }],
      ["0xa", { number: "0xb" }],
      ["0xa", { parentHash: target }],
    ] as const) {
      const { stack, stateRequests } = fixture((number) => number === height ? patch : {})
      const replay = Effect.flip(forkTraceTransaction(target, 10n))
      const failure = await Effect.runPromise(Effect.provide(replay, stack))
      expect(failure._tag).toBe("StateForkError")
      expect(stateRequests).toEqual([])
    }
  })

  it("detects a changed parent after number-based state reads", async () => {
    const { stack, stateRequests } = fixture((height, reads) =>
      height === "0x9" && reads > 0 ? { hash: target } : {}
    )
    const replay = Effect.flip(forkTraceTransaction(target, 10n))
    const failure = await Effect.runPromise(Effect.provide(replay, stack))
    expect(failure._tag).toBe("StateForkError")
    expect(stateRequests).toContain("eth_getBalance")
  })

  it("rechecks only the state height and accepts minimal headers without parentHash", async () => {
    for (const link of [parentHash, undefined]) {
      const { stack, reads } = fixture(() => ({ parentHash: link }))
      const trace = await Effect.runPromise(Effect.provide(forkTraceTransaction(target, 10n), stack))
      expect(trace.frame.to).toBe(to)
      expect(reads.get("0x9")).toBe(2)
      expect(reads.get("0xa")).toBe(1)
    }
  })

  it("rejects an unexpected height or a reorg while simulating", async () => {
    for (const patch of [{ number: "0x7" }, { hash: target }]) {
      const { stack } = fixture((_, reads) => "number" in patch || reads > 0 ? patch : {})
      const simulate = Effect.flip(forkSimulate({ blockNumber: 10n, from, to }))
      const failure = await Effect.runPromise(Effect.provide(simulate, stack))
      expect(failure._tag).toBe("StateForkError")
    }
  })
})
