import { performance } from "node:perf_hooks"
import { balanceHistory } from "../dist/testing/balance-history.js"
import { admit, pendingNonce, queuedCount, settle } from "../dist/testing/transaction-pool.js"
import { Effect, Layer } from "effect"
import {
  AbiCodec,
  AbiCodecZevm,
  testTransport,
  Transport,
  withTransportCache,
  withTransportRateLimit,
  AnvilCommon,
  ethCall,
  getBalance,
  getChainId,
  tevmRevert,
  tevmSetBalance,
  tevmSnapshot,
  TevmCoreLive,
} from "../dist/index.js"
import { effectiveGasPrice } from "../dist/replay/index.js"
import { DEFAULT_DEV_ACCOUNTS, ZevmBackendMemory } from "../dist/testing/index.js"
import { PostQuantumCrypto, PostQuantumCryptoLive } from "../dist/voltaire/index.js"

interface BenchResult {
  readonly name: string
  readonly unit: "ns/op" | "us/op"
  readonly samples: number
  readonly opsPerSample: number
  readonly totalOps: number
  readonly iqr: number
  readonly p50: number
  readonly p95: number
  readonly p99: number
  readonly opsPerSec: number
}

const args = new Set(process.argv.slice(2))
const smoke = args.has("--smoke") || process.env["BENCH_SMOKE"] === "1"
const jsonOut = args.has("--json")

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return sorted[idx] ?? 0
}

function measureSync(
  name: string,
  unit: "ns/op" | "us/op",
  warmupSamples: number,
  samples: number,
  opsPerSample: number,
  fn: () => void,
): BenchResult {
  for (let w = 0; w < warmupSamples; w++) {
    for (let i = 0; i < opsPerSample; i++) fn()
  }
  const perOpUs: number[] = []
  let totalMs = 0
  for (let s = 0; s < samples; s++) {
    const start = performance.now()
    for (let i = 0; i < opsPerSample; i++) fn()
    const elapsedMs = performance.now() - start
    totalMs += elapsedMs
    perOpUs.push((elapsedMs * 1_000) / opsPerSample)
  }
  perOpUs.sort((a, b) => a - b)
  const scale = unit === "ns/op" ? 1_000 : 1
  const totalOps = samples * opsPerSample
  return {
    name,
    unit,
    samples,
    opsPerSample,
    totalOps,
    iqr: (percentile(perOpUs, 75) - percentile(perOpUs, 25)) * scale,
    p50: percentile(perOpUs, 50) * scale,
    p95: percentile(perOpUs, 95) * scale,
    p99: percentile(perOpUs, 99) * scale,
    opsPerSec: totalMs > 0 ? (totalOps * 1_000) / totalMs : 0,
  }
}

async function measureAsync(
  name: string,
  unit: "ns/op" | "us/op",
  warmupSamples: number,
  samples: number,
  batchesPerSample: number,
  fn: () => Promise<void>,
  batchSize = 1,
): Promise<BenchResult> {
  const opsPerSample = batchesPerSample * batchSize
  for (let w = 0; w < warmupSamples; w++) {
    for (let i = 0; i < batchesPerSample; i++) await fn()
  }
  const perOpUs: number[] = []
  let totalMs = 0
  for (let s = 0; s < samples; s++) {
    const start = performance.now()
    for (let i = 0; i < batchesPerSample; i++) await fn()
    const elapsedMs = performance.now() - start
    totalMs += elapsedMs
    perOpUs.push((elapsedMs * 1_000) / opsPerSample)
  }
  perOpUs.sort((a, b) => a - b)
  const scale = unit === "ns/op" ? 1_000 : 1
  const totalOps = samples * opsPerSample
  return {
    name,
    unit,
    samples,
    opsPerSample,
    totalOps,
    iqr: (percentile(perOpUs, 75) - percentile(perOpUs, 25)) * scale,
    p50: percentile(perOpUs, 50) * scale,
    p95: percentile(perOpUs, 95) * scale,
    p99: percentile(perOpUs, 99) * scale,
    opsPerSec: totalMs > 0 ? (totalOps * 1_000) / totalMs : 0,
  }
}

const MemoryTevm = Layer.provideMerge(TevmCoreLive, Layer.merge(AnvilCommon, ZevmBackendMemory))

function memoryWorkloads(): BenchResult[] {
  const sender = DEFAULT_DEV_ACCOUNTS[0]
  const receiver = DEFAULT_DEV_ACCOUNTS[1]
  const pending = Array.from({ length: 64 }, (_, i) => ({ from: sender, nonce: BigInt(i), value: 1n }))
  const reversed = [...pending].reverse()
  const gap = pending.filter(tx => tx.nonce !== 31n)
  const accounts = new Map([[sender.toLowerCase(), { balance: 0n }]])
  const history = balanceHistory(accounts)
  for (let i = 0; i < 1024; i++) {
    accounts.set(sender.toLowerCase(), { balance: BigInt(i) })
    history.mark(sender)
    history.seal(i * 3)
  }
  let cursor = 0
  const measure = (name: string, check: () => boolean) =>
    measureSync(name, "us/op", smoke ? 2 : 5, smoke ? 6 : 20, smoke ? 20 : 200, () => {
      if (!check()) throw new Error(name + " returned an incorrect result")
    })
  return [
    measure("pool: first free nonce", () => pendingNonce(pending, sender, 0n) === 64n),
    measure("pool: queue depth after gap", () => queuedCount(gap, () => 0n) === 32),
    measure("pool: exact balance admission", () => {
      const result = admit(pending, sender, { balance: 65n, nonce: 0n }, 1n, undefined)
      return result.ok && result.nonce === 64n
    }),
    measure("pool: reverse-order settlement", () => {
      const a = { nonce: 0n, balance: 64n }
      const b = { nonce: 0n, balance: 0n }
      const result = settle(reversed, key => key === sender ? a : b, () => receiver)
      return result.included.length === 64 && a.balance === 0n && b.balance === 64n
    }),
    measure("history: sparse checkpoint lookup", () => {
      cursor = (cursor + 73) % 1024
      return history.read(sender.toLowerCase(), cursor * 3 + 1) === BigInt(cursor)
    }),
  ]
}

async function transportWorkloads(): Promise<BenchResult[]> {
  const capacity = 512
  const keys = Array.from({ length: capacity + 1 }, (_, i) => "0x" + i.toString(16).padStart(64, "0"))
  const results: BenchResult[] = []
  for (const [name, count, decorator] of [
    ["cache: cold fill", capacity, withTransportCache({ maxEntries: capacity })],
    ["cache: fill and FIFO churn", 4096, withTransportCache({ maxEntries: capacity })],
    ["rate limit: admitted burst", 4096, withTransportRateLimit({ maxRequests: 4096, window: "1 minute" })],
  ] as const) {
    let upstream = 0
    const layer = Layer.provide(decorator, testTransport((_, params) => Effect.sync(() => {
      upstream++
      return params[0]
    })))
    // Each batch gets fresh state. Cycling one key past capacity must miss on every call.
    const batch = Effect.gen(function* () {
      const transport = yield* Transport
      for (let i = 0; i < count; i++) {
        const key = keys[i % keys.length]!
        const value = yield* transport.request("eth_getBlockByHash", [key, false])
        if (value !== key) throw new Error(name + " returned the wrong key")
      }
    }).pipe(Effect.provide(layer))
    const run = async () => {
      upstream = 0
      await Effect.runPromise(batch)
      if (upstream !== count) throw new Error(name + " expected " + count + " upstream calls, got " + upstream)
    }
    results.push(await measureAsync(name, "us/op", smoke ? 1 : 3, smoke ? 3 : 20, 1, run, count))
  }
  return results
}

async function main() {
  const results: BenchResult[] = memoryWorkloads()
  const devAddr = DEFAULT_DEV_ACCOUNTS[0]

  // 1. Memory backend calls (eth_chainId + eth_getBalance + eth_call)
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const ctx = yield* Layer.build(MemoryTevm)
        const runCall = () =>
          Effect.runPromise(
            Effect.gen(function* () {
              const cid = yield* getChainId()
              const bal = yield* getBalance(devAddr)
              const res = yield* ethCall({ to: devAddr, data: "0xdeadbeef" })
              if (cid !== 31337n || bal !== 10_000n * 10n ** 18n || res !== "0xdeadbeef") {
                throw new Error("Unexpected memory backend call result")
              }
            }).pipe(Effect.provide(ctx)),
          )

        // Alternate fresh Layer scopes with the same three calls on a reused scope.
        const cold = () => Effect.runPromise(
          Effect.gen(function* () {
            const cid = yield* getChainId()
            const bal = yield* getBalance(devAddr)
            const res = yield* ethCall({ to: devAddr, data: "0xdeadbeef" })
            if (cid !== 31337n || bal !== 10_000n * 10n ** 18n || res !== "0xdeadbeef") {
              throw new Error("cold RPC mismatch")
            }
          }).pipe(Effect.provide(MemoryTevm)),
        )
        const pairs = [runCall, cold]
        const timings: number[][] = [[], []]
        for (let i = -4; i < (smoke ? 20 : 200); i++) {
          for (const j of [i & 1, 1 - (i & 1)]) {
            const start = performance.now()
            yield* Effect.promise(pairs[j]!)
            if (i >= 0) timings[j]!.push((performance.now() - start) * 1000)
          }
        }
        for (const [j, times] of timings.entries()) {
          times.sort((a, b) => a - b)
          results.push({
            name: j === 0 ? "3 RPCs (warm)" : "3 RPCs (cold Layer)",
            unit: "us/op", samples: times.length, opsPerSample: 1, totalOps: times.length,
            p50: percentile(times, 50), p95: percentile(times, 95), p99: percentile(times, 99),
            iqr: percentile(times, 75) - percentile(times, 25),
            opsPerSec: 1e6 * times.length / times.reduce((a, b) => a + b),
          })
        }

        // 2. Snapshot / mutate / revert stack roundtrip
        const targetAddr = "0x000000000000000000000000000000000000beef" as const
        let step = 1n
        const runSnapRevert = () =>
          Effect.runPromise(
            Effect.gen(function* () {
              const sid = yield* tevmSnapshot()
              yield* tevmSetBalance(targetAddr, step++)
              if ((yield* getBalance(targetAddr)) !== step - 1n) throw new Error("write mismatch")
              if (!(yield* tevmRevert(sid)) || (yield* getBalance(targetAddr)) !== 0n) {
                throw new Error("rollback mismatch")
              }
            }).pipe(Effect.provide(ctx)),
          )

        results.push(
          yield* Effect.promise(() =>
            measureAsync(
              "memory snapshot/mutate/revert",
              "us/op",
              smoke ? 3 : 8,
              smoke ? 10 : 30,
              smoke ? 10 : 40,
              runSnapRevert,
            ),
          ),
        )
      }),
    ),
  )

  // 3. EIP-1559 effectiveGasPrice calculation throughput
  const feeTuples: readonly [bigint, bigint, bigint][] = [
    [15_000_000_000n, 40_000_000_000n, 2_000_000_000n],
    [30_000_000_000n, 31_000_000_000n, 5_000_000_000n],
    [100_000_000_000n, 250_000_000_000n, 0n],
    [1_000_000_000n, 1_000_000_000n, 500_000_000n],
  ]
  let feeIdx = 0
  const prices = [17_000_000_000n, 31_000_000_000n, 100_000_000_000n, 1_000_000_000n]
  results.push(
    measureSync(
      "eip1559 effectiveGasPrice",
      "ns/op",
      smoke ? 4 : 12,
      smoke ? 15 : 50,
      smoke ? 5_000 : 25_000,
      () => {
        const tuple = feeTuples[feeIdx & 3]!
        feeIdx++
        if (effectiveGasPrice(tuple[0], undefined, tuple[1], tuple[2]) !== prices[(feeIdx - 1) & 3]) {
          throw new Error("fee mismatch")
        }
      },
    ),
  )


  // 4. Post-quantum ML-DSA-44 sign & verify throughput
  await Effect.runPromise(
    Effect.gen(function* () {
      const pq = yield* PostQuantumCrypto
      const seed = new Uint8Array(32).fill(0x42)
      const kp = yield* pq.mlDsaKeygen("44", seed)
      const msg = new TextEncoder().encode("tevm-effect post-quantum benchmark payload")
      let lastSig = yield* pq.mlDsaSign("44", msg, kp.secretKey)

      results.push(
        yield* Effect.promise(() =>
          measureAsync(
            "pq ML-DSA-44 sign",
            "us/op",
            smoke ? 2 : 5,
            smoke ? 6 : 20,
            smoke ? 2 : 5,
            async () => {
              lastSig = await Effect.runPromise(
                pq.mlDsaSign("44", msg, kp.secretKey).pipe(Effect.provide(PostQuantumCryptoLive)),
              )
            },
          ),
        ),
      )

      results.push(
        yield* Effect.promise(() =>
          measureAsync(
            "pq ML-DSA-44 verify",
            "us/op",
            smoke ? 2 : 5,
            smoke ? 6 : 20,
            smoke ? 3 : 10,
            async () => {
              const ok = await Effect.runPromise(
                pq.mlDsaVerify("44", lastSig, msg, kp.publicKey).pipe(Effect.provide(PostQuantumCryptoLive)),
              )
              if (!ok) throw new Error("ML-DSA-44 verification failed in benchmark")
            },
          ),
        ),
      )
    }).pipe(Effect.provide(PostQuantumCryptoLive)),
  )

  // Keep one cache through warmup and measurement, including the first miss.
  let upstream = 0
  const cached = Layer.provide(withTransportCache(), testTransport(() => Effect.sync(() => {
    upstream++
    return { blockNumber: "0x1", blockHash: "0xab" }
  })))
  await Effect.runPromise(
    Effect.gen(function* () {
      const transport = yield* Transport
      const read = () => transport.request("eth_getTransactionByHash", ["0x01"])
      results.push(
        yield* Effect.promise(() =>
          measureAsync("confirmed transaction cache", "us/op", 3, smoke ? 10 : 40, smoke ? 50 : 500, async () => {
            await Effect.runPromise(read())
          }),
        ),
      )
    }).pipe(Effect.provide(cached)),
  )
  if (upstream !== 1) throw new Error("Expected one cache miss")
  results.push(...await transportWorkloads())

  // Decode through the built-in service. Acquire the layer outside the timed loop.
  const abi = [{ type: "function", name: "f", outputs: [{ type: "uint8" }, { type: "bool" }] }]
  const data = `0x${"ff".padStart(64, "0")}${"1".padStart(64, "0")}` as const
  const codecLayer = Layer.provide(AbiCodecZevm, testTransport(() => Effect.die("unexpected RPC")))
  await Effect.runPromise(
    Effect.gen(function* () {
      const codec = yield* AbiCodec
      results.push(
        yield* Effect.promise(() =>
          measureAsync("static ABI (uint8, bool)", "us/op", 3, smoke ? 10 : 40, smoke ? 50 : 500, async () => {
            const values = await Effect.runPromise(codec.decodeFunctionResult(abi, "f", data))
            if (!Array.isArray(values) || values[0] !== 255n || values[1] !== true) {
              throw new Error("static ABI mismatch")
            }
          }),
        ),
      )
    }).pipe(Effect.provide(codecLayer)),
  )

  if (jsonOut) {
    console.log(JSON.stringify({ smoke, results }, null, 2))
    return
  }

  console.log(`@tevm/effect benchmark suite (mode=${smoke ? "smoke" : "full"})`)
  console.log(
    "workload".padEnd(34)
      + "IQR".padStart(14)
      + "p50".padStart(14)
      + "p95".padStart(14)
      + "p99".padStart(14)
      + "ops/sec".padStart(18)
      + "total ops".padStart(14),
  )
  console.log("-".repeat(108))
  for (const r of results) {
    console.log(
      r.name.padEnd(34)
        + `${r.iqr.toFixed(2)} ${r.unit}`.padStart(14)
        + `${r.p50.toFixed(2)} ${r.unit}`.padStart(14)
        + `${r.p95.toFixed(2)} ${r.unit}`.padStart(14)
        + `${r.p99.toFixed(2)} ${r.unit}`.padStart(14)
        + Math.round(r.opsPerSec).toLocaleString("en-US").padStart(18)
        + r.totalOps.toLocaleString("en-US").padStart(14),
    )
  }
}

await main()
