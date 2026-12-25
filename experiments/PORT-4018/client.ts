// HTTP clients shared by every arm, plus the strongest improvement available with the stock engine.
import { type ForkSimulateParams, type ReplayRpcClient } from "@tevm/effect/replay"
import { Effect } from "effect"
import { fork } from "node:child_process"
import { fileURLToPath } from "node:url"
import { stockSimulate } from "./fixture.ts"

export interface CountingClient extends ReplayRpcClient {
  readonly counts: { reads: number; posts: number }
}

interface Waiting {
  readonly method: string
  readonly params: ReadonlyArray<unknown>
  readonly resolve: (value: unknown) => void
  readonly reject: (cause: unknown) => void
}

/** `batch` joins reads issued in the same tick into one POST. `connections` caps parallel POSTs. */
export function httpClient(url: string, { batch, connections = Infinity }: { batch: boolean; connections?: number }): CountingClient {
  const counts = { reads: 0, posts: 0 }
  let queue: Array<Waiting> = []
  let scheduled = false
  let active = 0
  const pump = (): void => {
    while (queue.length > 0 && active < connections) {
      const group = queue.splice(0, batch ? queue.length : 1)
      active += 1
      counts.posts += 1
      void send(group).finally(() => {
        active -= 1
        pump()
      })
    }
  }
  const send = async (group: ReadonlyArray<Waiting>): Promise<void> => {
    try {
      const body = JSON.stringify(group.map(({ method, params }, id) => ({ jsonrpc: "2.0", id, method, params })))
      const response = await fetch(url, { method: "POST", body, headers: { "content-type": "application/json" } })
      const replies = await response.json() as Array<{ id: number; result?: unknown; error?: { message: string } }>
      for (const reply of replies) {
        const waiting = group[reply.id]!
        if (reply.error !== undefined) waiting.reject(new Error(reply.error.message))
        else waiting.resolve(reply.result)
      }
    } catch (cause) {
      for (const waiting of group) waiting.reject(cause)
    }
  }
  return {
    counts,
    request: <T>(method: string, params: ReadonlyArray<unknown> = []) =>
      Effect.tryPromise({
        try: () =>
          new Promise<T>((resolve, reject) => {
            counts.reads += 1
            queue.push({ method, params, resolve: resolve as (value: unknown) => void, reject })
            if (scheduled) return
            scheduled = true
            setImmediate(() => {
              scheduled = false
              pump()
            })
          }),
        catch: (cause) => cause,
      }),
  }
}

/** Rival: ask the node which state the call touches, fetch it in one round, then run stock. */
export const accessListSimulate = (params: ForkSimulateParams, rpc: ReplayRpcClient) =>
  Effect.gen(function*() {
    const block = `0x${params.blockNumber.toString(16)}`
    const ready = new Map<string, unknown>()
    const fetch = (method: string, args: ReadonlyArray<unknown>) =>
      Effect.tap(rpc.request<unknown>(method, args), (v) => Effect.sync(() => ready.set(`${method}:${JSON.stringify(args)}`, v)))
    const [list] = yield* Effect.all([
      rpc.request<{ accessList: ReadonlyArray<{ address: string; storageKeys: ReadonlyArray<string> }> }>(
        "eth_createAccessList",
        [{ from: params.from, to: params.to, data: params.data }, block],
      ),
      fetch("eth_chainId", []),
      fetch("eth_getBlockByNumber", [block, false]),
    ], { concurrency: "unbounded" })
    const reads: Array<[string, ReadonlyArray<unknown>]> = []
    for (const address of new Set([params.from, params.to, ...list.accessList.map((e) => e.address)])) {
      for (const method of ["eth_getBalance", "eth_getTransactionCount", "eth_getCode"]) reads.push([method, [address, block]])
    }
    for (const { address, storageKeys } of list.accessList) {
      for (const slot of storageKeys) reads.push(["eth_getStorageAt", [address, slot, block]])
    }
    yield* Effect.forEach(reads, ([method, args]) => fetch(method, args), { concurrency: "unbounded", discard: true })
    return yield* stockSimulate(params, {
      request: <T>(method: string, args: ReadonlyArray<unknown> = []) => {
        const key = `${method}:${JSON.stringify(args)}`
        return ready.has(key) ? Effect.succeed(ready.get(key) as T) : rpc.request<T>(method, args)
      },
    })
  })

export function startServer(delay: number, jitter = 0): Promise<{ url: string; stop: () => void }> {
  const child = fork(fileURLToPath(new URL("./server.ts", import.meta.url)), [String(delay), String(jitter)])
  return new Promise((resolve, reject) => {
    child.once("error", reject)
    child.once("exit", (code) => reject(new Error(`server exited with ${code}`)))
    child.once("message", (port) => resolve({ url: `http://127.0.0.1:${port}`, stop: () => child.disconnect() }))
  })
}
