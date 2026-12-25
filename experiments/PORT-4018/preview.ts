// Rehearsed fork simulation for @tevm/effect/replay.
//
// Stock `forkSimulate` learns which state it needs one dependency level at a time and forgets
// everything between calls. This module first runs the same `forkSimulate` offline, answering its
// RPC reads from remembered values, or from guesses when nothing is remembered. The reads made by
// that rehearsal are then fetched together at the requested block.
//
// Safety rule: a remembered or guessed value may only decide what to fetch and what to show as
// `predicted`. A `confirmed` result comes from a run in which every read was answered by the
// endpoint for this call.

import {
  CallEngine,
  type ForkReplayError,
  forkSimulate,
  type ForkSimulateParams,
  type ForkSimulateResult,
  isGuardedPrecompile,
  ReplayKeccak,
  type ReplayKeccakClient,
  ReplayMeterLive,
  ReplayRpc,
  type ReplayRpcClient,
} from "@tevm/effect/replay"
import { Effect, Exit } from "effect"

export interface Prediction {
  /** Outcome of the offline run. A failure here is only a failed guess. */
  readonly exit: Exit.Exit<ForkSimulateResult, ForkReplayError>
  /** Reads answered from nothing better than a guess. Zero means every value was seen before. */
  readonly guessedReads: number
}

export interface PreviewStats {
  /** Parallel fetch rounds, each at least one network round trip. */
  readonly rounds: number
  readonly requests: number
  /** Reads fetched early that the confirmed run did not use. */
  readonly unused: number
  readonly rehearsals: number
}

export interface PreviewResult {
  readonly result: ForkSimulateResult
  readonly stats: PreviewStats
}

export interface PreviewOptions {
  readonly onPredicted?: (prediction: Prediction) => void
  /**
   * When some state was never seen, also ask the endpoint for `eth_createAccessList`. The answer only
   * suggests reads. Endpoints without the method lose nothing but the request. Default false.
   */
  readonly useAccessList?: boolean
  /** Fetch rounds driven by rehearsal before falling back to stock hydration. Default 3. */
  readonly maxRounds?: number
  /** Largest number of reads fetched early in one round. Default 256. */
  readonly maxReadsPerRound?: number
}

interface Read {
  readonly method: string
  readonly params: ReadonlyArray<unknown>
}

const MAX_REMEMBERED = 50_000
const HEADER = "header"
const EMPTY_WORD = `0x${"0".repeat(64)}`
// Two different non-zero guesses. A read made under both does not depend on the guess itself.
const FILLS = [`0x${"0".repeat(39)}1${"0".repeat(23)}7`, `0x${"0".repeat(39)}1${"0".repeat(23)}b`]

const exactKey = (read: Read): string => `${read.method}:${JSON.stringify(read.params)}`

/** Values seen at any block of ONE endpoint. Used for prediction, never for a confirmed result. */
export class ForkMemory {
  readonly #seen = new Map<string, unknown>()
  /** Reads of the last confirmed run, used to skip dependency levels in the next rehearsal. */
  lastReads: ReadonlyArray<Read> = []

  static key(read: Read, block: string): string {
    if (read.method === "eth_getBlockByNumber") return read.params[0] === block ? HEADER : exactKey(read)
    return `${read.method}:${JSON.stringify(read.params.slice(0, read.method === "eth_getStorageAt" ? 2 : 1))}`
  }

  get(key: string): unknown {
    return this.#seen.get(key)
  }

  set(key: string, value: unknown): void {
    this.#seen.delete(key)
    this.#seen.set(key, value)
    if (this.#seen.size > MAX_REMEMBERED) {
      for (const oldest of this.#seen.keys()) {
        this.#seen.delete(oldest)
        break
      }
    }
  }

  get size(): number {
    return this.#seen.size
  }
}

function guess(read: Read, fill: string): unknown {
  switch (read.method) {
    case "eth_chainId":
      return "0x1"
    case "eth_getBalance":
      return "0xd3c21bcecceda1000000"
    case "eth_getTransactionCount":
      return "0x1"
    case "eth_getCode":
      return "0x"
    case "eth_getBlockByNumber":
      return {
        number: read.params[0],
        hash: EMPTY_WORD,
        timestamp: `0x${Math.floor(Date.now() / 1000).toString(16)}`,
        gasLimit: "0x1c9c380",
        transactions: [],
      }
    default:
      return fill
  }
}

/**
 * Hand the engine a known set of state in one step instead of one dependency level per run.
 * The extra keys go through stock hydration like any other missing key. `touched` reports which
 * of them the finished execution used.
 */
function planned(
  engine: CallEngine.Shape,
  plan: ReadonlyArray<Read>,
  touched: Set<string>,
): CallEngine.Shape {
  const accounts = new Set<string>()
  const slots = new Map<string, { readonly address: string; readonly slot: bigint }>()
  for (const { method, params } of plan) {
    const address = String(params[0])
    if (isGuardedPrecompile(address, 3)) continue
    if (method === "eth_getCode") accounts.add(address)
    if (method === "eth_getStorageAt") slots.set(`${address}:${params[1]}`, { address, slot: BigInt(String(params[1])) })
  }
  let offered = accounts.size + slots.size === 0
  return CallEngine.of({
    info: engine.info,
    execute: (call, state) => {
      if (!offered) {
        offered = true
        const have = new Set(state.accounts.map((a) => a.address))
        const missing = [...accounts].filter((a) => !have.has(a))
        if (missing.length + slots.size > 0) {
          return Effect.succeed({
            _tag: "Missing",
            accounts: missing,
            storageSlots: [...slots.values()],
            codeHashes: [],
            blockHashes: [],
          })
        }
      }
      return Effect.tap(engine.execute(call, state), (outcome) =>
        Effect.sync(() => {
          const used = outcome._tag === "Done"
            ? { accounts: outcome.accessed.addresses, slots: outcome.accessed.slots }
            : { accounts: outcome.accounts, slots: outcome.storageSlots }
          for (const a of used.accounts) touched.add(a.toLowerCase())
          for (const s of used.slots) touched.add(`${s.address.toLowerCase()}:0x${s.slot.toString(16).padStart(64, "0")}`)
        }))
    },
  })
}

const touches = (touched: ReadonlySet<string>, { method, params }: Read): boolean => {
  if (method === "eth_getStorageAt") return touched.has(`${params[0]}:${params[1]}`)
  if (method === "eth_chainId" || method === "eth_getBlockByNumber") return true
  return touched.has(String(params[0]))
}

function accessListReads(reply: unknown, block: string): ReadonlyArray<Read> {
  if (typeof reply !== "object" || reply === null || !("accessList" in reply) || !Array.isArray(reply.accessList)) return []
  const reads: Array<Read> = []
  for (const entry of reply.accessList) {
    if (typeof entry?.address !== "string" || !Array.isArray(entry.storageKeys)) continue
    const address = entry.address.toLowerCase()
    for (const method of ["eth_getBalance", "eth_getTransactionCount", "eth_getCode"]) {
      reads.push({ method, params: [address, block] })
    }
    for (const slot of entry.storageKeys) {
      if (typeof slot === "string" && /^0x[0-9a-fA-F]{64}$/.test(slot)) {
        reads.push({ method: "eth_getStorageAt", params: [address, slot.toLowerCase(), block] })
      }
    }
  }
  return reads
}

interface Rehearsal {
  readonly exit: Exit.Exit<ForkSimulateResult, ForkReplayError>
  readonly reads: ReadonlyMap<string, Read>
  readonly guessed: number
  readonly guessedStorage: boolean
  /** True when every read was answered by the endpoint during this call. */
  readonly confirmed: boolean
}

function memoKeccak(inner: ReplayKeccakClient): ReplayKeccakClient {
  const known = new Map<string, string>()
  return {
    hashHex: (hex) => {
      const hit = known.get(hex)
      if (hit !== undefined) return Effect.succeed(hit)
      return Effect.tap(inner.hashHex(hex), (hash) => Effect.sync(() => known.set(hex, hash)))
    },
  }
}

const rehearse = (
  params: ForkSimulateParams,
  block: string,
  memory: ForkMemory,
  confirmed: ReadonlyMap<string, unknown>,
  fill: string,
  plan: ReadonlyArray<Read>,
): Effect.Effect<Rehearsal, never, CallEngine> =>
  Effect.gen(function*() {
    const touched = new Set([params.from, params.to].map((a) => String(a).toLowerCase()))
    const engine = planned(yield* CallEngine, plan, touched)
    const reads = new Map<string, Read>()
    let guessed = 0
    let guessedStorage = false
    let allConfirmed = true
    const offline: ReplayRpcClient = {
      request: <T>(method: string, rpcParams: ReadonlyArray<unknown> = []) =>
        Effect.sync(() => {
          const read = { method, params: rpcParams }
          const key = exactKey(read)
          reads.set(key, read)
          if (confirmed.has(key)) return confirmed.get(key) as T
          allConfirmed = false
          const remembered = memory.get(ForkMemory.key(read, block))
          if (remembered === undefined) {
            guessed += 1
            if (method === "eth_getStorageAt") guessedStorage = true
            return guess(read, fill) as T
          }
          if (method === "eth_getBlockByNumber" && typeof remembered === "object") {
            return { ...remembered, number: rpcParams[0] } as T
          }
          return remembered as T
        }),
    }
    const exit = yield* Effect.exit(
      forkSimulate(params).pipe(
        Effect.provideService(ReplayRpc, offline),
        Effect.provideService(CallEngine, engine),
        Effect.provide(ReplayMeterLive),
      ),
    )
    for (const [key, read] of reads) if (!touches(touched, read)) reads.delete(key)
    return { exit, reads, guessed, guessedStorage, confirmed: allConfirmed }
  })

/** Simulate like `forkSimulate`, rehearsing offline first. Reuse `memory` across calls to one endpoint. */
export const previewSimulate = (
  params: ForkSimulateParams,
  memory: ForkMemory,
  options: PreviewOptions = {},
): Effect.Effect<PreviewResult, ForkReplayError, CallEngine | ReplayRpc> =>
  Effect.gen(function*() {
    const rpc = yield* ReplayRpc
    const keccak = memoKeccak(yield* ReplayKeccak)
    const block = `0x${params.blockNumber.toString(16)}`
    const maxRounds = options.maxRounds ?? 3
    const maxReads = options.maxReadsPerRound ?? 256
    const confirmed = new Map<string, unknown>()
    const fetched = new Map<string, Read>()
    const attempted = new Set<string>()
    let suggested: ReadonlyArray<Read> = []
    let rounds = 0
    let requests = 0
    let rehearsals = 0

    const fetch = (read: Read) =>
      Effect.tap(Effect.suspend(() => {
        requests += 1
        return rpc.request<unknown>(read.method, read.params)
      }), (value) =>
        Effect.sync(() => {
          confirmed.set(exactKey(read), value)
          fetched.set(exactKey(read), read)
          if (value !== null && value !== undefined) memory.set(ForkMemory.key(read, block), value)
        }))

    const run = (fill: string) => {
      rehearsals += 1
      // After the first round only confirmed reads are offered, so a run that ends up `confirmed`
      // has no remembered value anywhere in its state.
      const plan = rounds === 0 ? memory.lastReads : [...fetched.values()]
      return rehearse(params, block, memory, confirmed, fill, plan).pipe(Effect.provideService(ReplayKeccak, keccak))
    }

    const stats = (used: ReadonlySet<string>): PreviewStats => {
      let unused = 0
      for (const key of confirmed.keys()) if (!used.has(key)) unused += 1
      return { rounds, requests, unused, rehearsals }
    }

    const suggest = Effect.suspend(() => {
      requests += 1
      return rpc.request<unknown>("eth_createAccessList", [
        { from: params.from, to: params.to, data: params.data, value: `0x${(params.value ?? 0n).toString(16)}` },
        block,
      ])
    }).pipe(Effect.tap((reply) => Effect.sync(() => suggested = accessListReads(reply, block))))

    while (rounds < maxRounds) {
      const main = yield* run(EMPTY_WORD)
      if (rounds === 0) options.onPredicted?.({ exit: main.exit, guessedReads: main.guessed })
      if (main.confirmed) {
        memory.lastReads = [...main.reads.values()]
        return { result: yield* main.exit, stats: stats(new Set(main.reads.keys())) }
      }
      const wanted = new Map(main.reads)
      for (const read of suggested) wanted.set(exactKey(read), read)
      // Unknown state read as zero often stops at a check such as `balance >= amount`.
      if (main.guessedStorage && !(Exit.isSuccess(main.exit) && main.exit.value.status === "success")) {
        const first = yield* run(FILLS[0]!)
        const second = yield* run(FILLS[1]!)
        for (const [key, read] of first.reads) if (second.reads.has(key)) wanted.set(key, read)
      }
      const batch: Array<Read> = []
      for (const [key, read] of wanted) {
        if (attempted.has(key) || batch.length >= maxReads) continue
        attempted.add(key)
        batch.push(read)
      }
      if (batch.length === 0) break
      const askList = options.useAccessList === true && rounds === 0 && main.guessed > 0
      rounds += 1
      // A failed early read is dropped here. The run below asks again if it really needs the value,
      // so an unneeded read can never fail the simulation.
      yield* Effect.all(
        [...batch.map((read) => Effect.ignore(fetch(read))), ...(askList ? [Effect.ignore(suggest)] : [])],
        { concurrency: "unbounded", discard: true },
      )
    }

    const used = new Map<string, Read>()
    const live: ReplayRpcClient = {
      request: <T>(method: string, rpcParams: ReadonlyArray<unknown> = []) =>
        Effect.suspend(() => {
          const read = { method, params: rpcParams }
          const key = exactKey(read)
          used.set(key, read)
          return confirmed.has(key)
            ? Effect.succeed(confirmed.get(key) as T)
            : fetch(read) as Effect.Effect<T, unknown>
        }),
    }
    const touched = new Set([params.from, params.to].map((a) => String(a).toLowerCase()))
    const result = yield* forkSimulate(params).pipe(
      Effect.provideService(ReplayRpc, live),
      Effect.provideService(CallEngine, planned(yield* CallEngine, [...fetched.values()], touched)),
      Effect.provide(ReplayMeterLive),
      Effect.provideService(ReplayKeccak, keccak),
    )
    for (const [key, read] of used) if (!touches(touched, read)) used.delete(key)
    memory.lastReads = [...used.values()]
    return { result, stats: stats(new Set(used.keys())) }
  })
