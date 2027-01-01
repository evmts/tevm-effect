// Records one contract read at every boundary, then measures each boundary.
// The published package is used unchanged; only the injected ZevmBackend is wrapped.
import assert from "node:assert/strict"
import { writeFileSync } from "node:fs"
import { cpus } from "node:os"
import { Effect, Layer } from "effect"
import * as T from "@tevm/effect"
import { ZevmBackendNode } from "@tevm/effect/platform/node"
import { VoltaireAbiCodecLive } from "@tevm/effect/voltaire"

const address = "0x0000000000000000000000000000000000004242"
const abi = [{ type: "function", name: "answer", inputs: [], outputs: [{ name: "", type: "uint256" }] }]
const answer = { name: "Answer", address, deployedBytecode: "0x602a60005260206000f3" }

/** Wrap ZevmBackendNode so every raw JSON string and close call is visible. */
function observed(log, { record, delay }) {
  return Layer.effect(T.ZevmBackend, Effect.gen(function* () {
    const backend = yield* T.ZevmBackend
    return {
      ...backend,
      createNode: (config) =>
        Effect.map(backend.createNode(config), (node) => {
          log.config = config
          log.node = node
          if (!record) return node
          log.handle = {
            rpc: (raw) =>
              Effect.gen(function* () {
                log.active += 1
                log.peak = Math.max(log.peak, log.active)
                if (delay) yield* Effect.sleep(delay)
                const response = yield* node.rpc(raw)
                log.active -= 1
                log.wire.push({ request: raw, response })
                return response
              }),
            close: () => Effect.andThen(Effect.sync(() => { log.closed += 1 }), node.close()),
          }
          return log.handle
        }),
    }
  })).pipe(Layer.provide(ZevmBackendNode()))
}
const newLog = () => ({ wire: [], active: 0, peak: 0, closed: 0 })
const stack = (log, options = {}) => {
  const engine = Layer.provide(T.TevmEngineLayer, Layer.merge(T.AnvilCommon, observed(log, options)))
  return Layer.merge(
    Layer.provideMerge(T.TransportWithPredeploys, Layer.merge(engine, T.makePredeploysLayer([answer]))),
    VoltaireAbiCodecLive,
  )
}
const read = T.bindContract({ address, abi }).read("answer")

// 1. One read, recorded.
const log = newLog()
let startup
const value = await Effect.runPromise(Effect.gen(function* () {
  startup = log.wire.splice(0)
  return yield* read
}).pipe(Effect.provide(stack(log, { record: true }))))
assert.equal(value, 42n)
assert.equal(log.wire.length, 1)
assert.equal(log.closed, 1)

// 2. Eight concurrent requests through a deliberately slow backend: does the lock hold?
// The control sends the same eight straight to the handle, bypassing Evm.
const slow = newLog()
let locked, unlocked
await Effect.runPromise(Effect.gen(function* () {
  slow.peak = 0
  yield* Effect.all(Array.from({ length: 8 }, () => T.getChainId()), { concurrency: "unbounded" })
  locked = slow.peak
  slow.peak = 0
  const chainId = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] })
  yield* Effect.all(Array.from({ length: 8 }, () => slow.handle.rpc(chainId)), { concurrency: "unbounded" })
  unlocked = slow.peak
}).pipe(Effect.provide(stack(slow, { record: true, delay: 5 }))))
assert.equal(locked, 1)
assert.equal(unlocked, 8)

// 3. Median cost of the same eth_call entered at each boundary, on an unwrapped node.
const samples = 2000
const warmup = 1000
const params = JSON.parse(log.wire[0].request).params
const captured = newLog()
const timings = await Effect.runPromise(Effect.gen(function* () {
  const evm = yield* T.Evm
  const transport = yield* T.Transport
  const cases = {
    "node.rpc": captured.node.rpc(log.wire[0].request),
    "Evm.request": evm.request("eth_call", params),
    "Transport.request": transport.request("eth_call", params),
    "contract.read": read,
  }
  const names = Object.keys(cases)
  const out = Object.fromEntries(names.map((name) => [name, []]))
  for (let i = -warmup; i < samples; i++) {
    for (let k = 0; k < names.length; k++) {
      const name = names[(k + i + warmup) % names.length] // rotate order
      const start = process.hrtime.bigint()
      yield* cases[name]
      const elapsed = Number(process.hrtime.bigint() - start) / 1000
      if (i >= 0) out[name].push(elapsed)
    }
  }
  return out
}).pipe(Effect.provide(stack(captured))))

const quantile = (values, q) => values.toSorted((a, b) => a - b)[Math.floor(q * (values.length - 1))]
const report = {
  recordedAt: new Date().toISOString(),
  node: process.version,
  platform: `${process.platform}-${process.arch}`,
  cpu: cpus()[0].model,
  config: log.config,
  startup,
  read: { value: String(value), wire: log.wire },
  closeCallsAfterScope: log.closed,
  lock: { concurrentRequests: 8, simulatedDelayMs: 5, peakInFlight: locked, peakWithoutLock: unlocked },
  timing: {
    unit: "microseconds",
    samples,
    warmup,
    boundaries: Object.fromEntries(Object.entries(timings).map(([name, values]) => [
      name,
      Object.fromEntries([["p25", 0.25], ["p50", 0.5], ["p75", 0.75]].map(([k, q]) => [k, +quantile(values, q).toFixed(2)])),
    ])),
  },
}
const text = JSON.stringify(report, null, 2) + "\n"
if (process.argv[2]) writeFileSync(process.argv[2], text)
console.log(text)
