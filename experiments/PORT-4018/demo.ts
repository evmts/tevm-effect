// Live preview: the user edits the amount while blocks advance. One line per edit.
import { ReplayRpc } from "@tevm/effect/replay"
import { Effect, Exit } from "effect"
import { httpClient, startServer } from "./client.ts"
import { engineRuntime, stockSimulate, swapCall, user } from "./fixture.ts"
import { ForkMemory, previewSimulate } from "./preview.ts"

const server = await startServer(50)
const runtime = engineRuntime()
const memory = new ForkMemory()
const amountOut = (output: Uint8Array) => (Number(BigInt(`0x${Buffer.from(output).toString("hex") || "0"}`)) / 1e18).toFixed(6)
for (const [i, tenths] of [10n, 11n, 15n, 15n, 20n].entries()) {
  const params = swapCall(500n + BigInt(i), 1n, 2n, user(3n), tenths * 10n ** 17n)
  let start = performance.now()
  await runtime.runPromise(stockSimulate(params, httpClient(server.url, { batch: true })))
  const stock = performance.now() - start
  let predicted = ""
  start = performance.now()
  const { result } = await runtime.runPromise(
    previewSimulate(params, memory, {
      onPredicted: ({ exit, guessedReads }) => {
        const shown = Exit.isSuccess(exit) && guessedReads === 0 ? amountOut(exit.value.output) : "none"
        predicted = `${shown} after ${(performance.now() - start).toFixed(0)} ms`
      },
    }).pipe(Effect.provideService(ReplayRpc, httpClient(server.url, { batch: true }))),
  )
  const confirmed = performance.now() - start
  console.log(
    `block ${params.blockNumber} pay ${Number(tenths) / 10}: predicted ${predicted}, confirmed ${amountOut(result.output)}`
      + ` after ${confirmed.toFixed(0)} ms (stock ${stock.toFixed(0)} ms)`,
  )
}
server.stop()
await runtime.dispose()
