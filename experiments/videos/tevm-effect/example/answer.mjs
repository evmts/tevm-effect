// region: stack
import { Effect, Layer } from "effect"
import * as T from "@tevm/effect"
import { ZevmBackendNode } from "@tevm/effect/platform/node"
import { VoltaireAbiCodecLive } from "@tevm/effect/voltaire"

const address = "0x0000000000000000000000000000000000004242"
const code = "0x602a60005260206000f3" // returns 42

const engine = Layer.provide(
  T.TevmEngineLayer,
  Layer.merge(T.AnvilCommon, ZevmBackendNode()),
)
const contracts = T.makePredeploysLayer([
  { name: "Answer", address, deployedBytecode: code },
])
const Stack = Layer.merge(
  Layer.provide(T.TransportWithPredeploys, Layer.merge(engine, contracts)),
  VoltaireAbiCodecLive,
)
// endregion

const abi = [{
  type: "function",
  name: "answer",
  inputs: [],
  outputs: [{ name: "", type: "uint256" }],
}]

// region: program
const program = Effect.gen(function* () {
  const contract = T.bindContract({ address, abi })
  console.log("answer  ", yield* contract.read("answer"))

  yield* T.withSnapshot(Effect.gen(function* () {
    yield* T.tevmSetBalance(address, 5n)
    console.log("inside  ", yield* T.getBalance(address))
  }))
  console.log("after   ", yield* T.getBalance(address))

  yield* T.tevmMineDetailed({ blocks: 2 })
  console.log("block   ", yield* T.getBlockNumber())
})
// endregion

// region: failure
const failure = T.tevmRevert("0xdead").pipe(
  Effect.match({
    onSuccess: () => "unexpected success",
    onFailure: (error) => error._tag,
  }),
)
// endregion

// region: run
await Effect.runPromise(program.pipe(Effect.provide(Stack)))
console.log("bad id  ", await Effect.runPromise(failure.pipe(Effect.provide(Stack))))
// endregion
