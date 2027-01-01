// Same contract read on the in-memory test backend: it answers, but does not execute bytecode.
import { Effect, Layer } from "effect"
import * as T from "@tevm/effect"
import { ZevmBackendMemory } from "@tevm/effect/testing"

const address = "0x0000000000000000000000000000000000004242"
const Stack = Layer.provide(T.TevmEngineLayer, Layer.merge(T.AnvilCommon, ZevmBackendMemory))
const program = Effect.gen(function* () {
  yield* T.tevmSetAccount({ address, code: "0x602a60005260206000f3" })
  console.log("eth_call", yield* T.ethCall({ to: address, data: "0x85bb7d69" }))
})
await Effect.runPromise(program.pipe(Effect.provide(Stack)))
