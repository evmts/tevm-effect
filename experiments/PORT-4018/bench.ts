// Stock vs eth_createAccessList prefetch vs rehearsal (without and with the access list) on identical calls. Arm order rotates per sample.
// Usage: node bench.ts [samples] [network index, default all]
import { type ForkSimulateParams, type ForkSimulateResult, ReplayRpc } from "@tevm/effect/replay"
import { Effect } from "effect"
import { accessListSimulate, httpClient, startServer } from "./client.ts"
import { chaseCall, engineRuntime, spinCall, stockSimulate, sumCall, swapCall, user } from "./fixture.ts"
import { ForkMemory, previewSimulate } from "./preview.ts"

const samples = Number(process.argv[2] ?? 20)
const runtime = engineRuntime()
const E18 = 10n ** 18n
const quantile = (xs: ReadonlyArray<number>, q: number): number =>
  [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * q))]!
const text = (r: ForkSimulateResult): string => `${r.status}:${r.gasUsed}:${Buffer.from(r.output).toString("hex")}`

interface Case {
  readonly name: string
  readonly call: (i: number) => ForkSimulateParams
  /** Runs before each timed sample against the same memory. Absent: memory starts empty. */
  readonly before?: (i: number) => ForkSimulateParams
}
const swap = (i: number, from = 1n, to = 3n, amount = E18, pool = 2n) =>
  swapCall(10_000n + BigInt(i) * 2n, from, pool, user(to), amount)
const at = (block: number, make: (b: bigint) => ForkSimulateParams) => make(10_000n + BigInt(block) * 2n)
const cases: ReadonlyArray<Case> = [
  { name: "swap, first use", call: (i) => swap(i) },
  { name: "swap, next block", before: (i) => swap(i), call: (i) => swap(i + 1) },
  { name: "swap, new amount", before: (i) => swap(i), call: (i) => swap(i + 1, 1n, 3n, E18 + BigInt(i) + 1n) },
  { name: "swap, new recipient", before: (i) => swap(i), call: (i) => swap(i + 1, 1n, 5n) },
  { name: "swap, new sender", before: (i) => swap(i), call: (i) => swap(i + 1, 7n, 5n) },
  { name: "swap, new pool", before: (i) => swap(i), call: (i) => swap(i + 1, 1n, 3n, E18, 5n) },
  { name: "adverse: moving pointer chain", before: (i) => at(i, chaseCall), call: (i) => at(i + 1, chaseCall) },
  { name: "adverse: 60-item list, first use", call: (i) => at(i, sumCall) },
  { name: "adverse: 60-item list, next block", before: (i) => at(i, sumCall), call: (i) => at(i + 1, sumCall) },
  { name: "adverse: gas burn on zero, first use", call: (i) => at(i, spinCall) },
]
const networks = [
  { name: "50 ms, batched", delay: 50, jitter: 0, batch: true, connections: Infinity },
  { name: "10 ms, batched", delay: 10, jitter: 0, batch: true, connections: Infinity },
  { name: "50 ms + 0..200 ms jitter, 6 connections, no batching", delay: 50, jitter: 200, batch: false, connections: 6 },
]

const only = process.argv[3]
for (const network of only === undefined ? networks : [networks[Number(only)]!]) {
  const server = await startServer(network.delay, network.jitter)
  console.log(`\n## ${network.name} (${samples} samples per arm)\n`)
  console.log("| workload | stock p50 / p95 ms | access list p50 / p95 ms | rehearsal p50 / p95 ms | rehearsal + list p50 / p95 ms | predicted p50 / p95 ms | requests stock / list / rehearsal / + list | rehearsal vs stock | rehearsal vs list |")
  console.log("| --- | --- | --- | --- | --- | --- | --- | --- | --- |")
  for (const { name, call, before } of cases) {
    const times = { stock: [] as Array<number>, list: [] as Array<number>, rehearsal: [] as Array<number>, both: [] as Array<number>, predicted: [] as Array<number> }
    const reads = { stock: 0, list: 0, rehearsal: 0, both: 0 }
    for (let i = -2; i < samples; i++) { // two unrecorded warm-up samples
      const params = call(i + 2)
      const memories = { rehearsal: new ForkMemory(), both: new ForkMemory() }
      const fresh = () => httpClient(server.url, network)
      if (before !== undefined) {
        for (const memory of [memories.rehearsal, memories.both]) {
          await runtime.runPromise(previewSimulate(before(i + 2), memory).pipe(Effect.provideService(ReplayRpc, fresh())))
        }
      }
      await runtime.runPromise(accessListSimulate(params, fresh())) // fills the server's access list cache
      const outputs = new Set<string>()
      let predictedAt = 0
      const rehearsed = async (rpc: ReturnType<typeof fresh>, memory: ForkMemory, useAccessList: boolean) => {
        const start = performance.now()
        const onPredicted = () => predictedAt = performance.now() - start
        const { result } = await runtime.runPromise(
          previewSimulate(params, memory, { onPredicted, useAccessList }).pipe(Effect.provideService(ReplayRpc, rpc)),
        )
        return result
      }
      const arms = {
        stock: (rpc: ReturnType<typeof fresh>) => runtime.runPromise(stockSimulate(params, rpc)),
        list: (rpc: ReturnType<typeof fresh>) => runtime.runPromise(accessListSimulate(params, rpc)),
        both: (rpc: ReturnType<typeof fresh>) => rehearsed(rpc, memories.both, true),
        rehearsal: (rpc: ReturnType<typeof fresh>) => rehearsed(rpc, memories.rehearsal, false),
      }
      const order = ["stock", "list", "rehearsal", "both"] as const
      for (let k = 0; k < 4; k++) {
        const arm = order[(i + 2 + k) % 4]!
        const rpc = fresh()
        const start = performance.now()
        const result = await arms[arm](rpc)
        const elapsed = performance.now() - start
        outputs.add(text(result))
        if (i < 0) continue
        times[arm].push(elapsed)
        reads[arm] += rpc.counts.reads
        if (arm === "rehearsal") times.predicted.push(predictedAt)
      }
      if (outputs.size !== 1) throw new Error(`${name}: arms disagree: ${[...outputs].join(" | ")}`)
    }
    const show = (xs: ReadonlyArray<number>) => `${quantile(xs, 0.5).toFixed(1)} / ${quantile(xs, 0.95).toFixed(1)}`
    const p50 = quantile(times.rehearsal, 0.5)
    const mean = (n: number) => (n / samples).toFixed(0)
    console.log(
      `| ${name} | ${show(times.stock)} | ${show(times.list)} | ${show(times.rehearsal)} | ${show(times.both)} | ${show(times.predicted)}`
        + ` | ${mean(reads.stock)} / ${mean(reads.list)} / ${mean(reads.rehearsal)} / ${mean(reads.both)}`
        + ` | ${(quantile(times.stock, 0.5) / p50).toFixed(2)}x | ${(quantile(times.list, 0.5) / p50).toFixed(2)}x |`,
    )
  }
  server.stop()
}
await runtime.dispose()
