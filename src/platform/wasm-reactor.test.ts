import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { Effect, Layer } from "effect"
import { describe, expect, it } from "vitest"
import { Evm, EvmLive, makeCommonLayer, ZevmBackend } from "../index.vibe"
import { ZevmBackendWasm } from "./wasm.vibe"

const wasm = createRequire(import.meta.url).resolve("@evmts/zevm/zevm.wasm")
const bytes = new Uint8Array(readFileSync(wasm))
const target = "0x0000000000000000000000000000000000004242"

describe("installed ZEVM WebAssembly reactor", () => {
  for (const hardfork of ["london", "shanghai"] as const) {
    it("runs the configured " + hardfork + " rules through the public Evm layer", async () => {
      const common = makeCommonLayer({ chainId: 31337, hardfork })
      const engine = Layer.provide(EvmLive, Layer.merge(common, ZevmBackendWasm({ bytes })))
      const program = Effect.gen(function* () {
        const evm = yield* Evm
        expect(yield* evm.nodeInfo()).toMatchObject({ chainId: "0x7a69", hardFork: hardfork })
        // PUSH0 was introduced in Shanghai. The same code must revert under London.
        yield* evm.request("zevm_setCode", [target, "0x5f60005260206000f3"])
        const call = evm.request("eth_call", [{ to: target }, "latest"])
        if (hardfork === "london") expect((yield* Effect.flip(call))._tag).toBe("ExecutionRevertedError")
        else expect(yield* call).toBe("0x" + "00".repeat(32))
      })
      await Effect.runPromise(Effect.provide(program, engine))
    })
  }

  it("rejects unknown hardforks, serves requests and closes the handle on scope exit", async () => {
    const module = await WebAssembly.compile(bytes)
    const read = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId" })
    const acquire = Effect.gen(function* () {
      const backend = yield* ZevmBackend
      const invalid = yield* Effect.flip(backend.createNode({ hardfork: "no-such-fork" }))
      expect(invalid._tag).toBe("ZevmBindingError")
      const node = yield* backend.createNode({ chainId: 42 })
      for (let i = 0; i < 3; i++) {
        const response = yield* node.rpc(read)
        expect(JSON.parse(response ?? "null")).toEqual({ jsonrpc: "2.0", id: 1, result: "0x2a" })
      }
      expect(yield* node.rpc(JSON.stringify({ jsonrpc: "2.0", method: "eth_chainId" }))).toBeNull()
      return node
    })
    const node = await Effect.runPromise(Effect.scoped(Effect.provide(acquire, ZevmBackendWasm({ module }))))
    const closed = await Effect.runPromise(Effect.flip(node.rpc(read)))
    expect(closed._tag).toBe("ZevmBindingError")
    expect(closed.reason).toMatch(/closed/)
    await Effect.runPromise(node.close())
  })
})
