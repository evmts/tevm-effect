import { ReplayRpc, type ForkSimulateParams, type ForkSimulateResult, type ReplayRpcClient } from "@tevm/effect/replay"
import { Effect, Exit } from "effect"
import assert from "node:assert/strict"
import { after, test } from "node:test"
import {
  ADVERSE,
  addr,
  chaseCall,
  engineRuntime,
  localRpc,
  makeChain,
  POOLS,
  quote,
  reserves,
  spinCall,
  stockSimulate,
  sumCall,
  swapCall,
  user,
  USERS,
} from "./fixture.ts"
import { ForkMemory, type Prediction, previewSimulate } from "./preview.ts"

const chain = makeChain()
const runtime = engineRuntime()
after(() => runtime.dispose())

const E18 = 10n ** 18n
const comparable = ({ stats: _, ...rest }: ForkSimulateResult) => rest
const stock = (params: ForkSimulateParams, rpc: ReplayRpcClient) => runtime.runPromiseExit(stockSimulate(params, rpc))
const preview = (
  params: ForkSimulateParams,
  memory: ForkMemory,
  rpc: ReplayRpcClient,
  onPredicted?: (p: Prediction) => void,
  useAccessList = false,
) => runtime.runPromiseExit(previewSimulate(params, memory, { onPredicted, useAccessList }).pipe(Effect.provideService(ReplayRpc, rpc)))
const outputOf = (r: ForkSimulateResult): bigint => BigInt(`0x${Buffer.from(r.output).toString("hex") || "0"}`)

function value<A, E>(exit: Exit.Exit<A, E>): A {
  if (!Exit.isSuccess(exit)) throw new Error(`expected success: ${JSON.stringify(exit)}`)
  return exit.value
}

test("the fixture swap matches the closed-form quote", async () => {
  const got = value(await stock(swapCall(500n, 1n, 2n, user(3n), E18), localRpc(chain).client))
  assert.equal(got.status, "success")
  assert.equal(outputOf(got), quote(reserves(2n, 500n), E18))
})

test("a repeat at a new block needs one fetch round and returns that block's value", async () => {
  const memory = new ForkMemory()
  value(await preview(swapCall(500n, 1n, 2n, user(3n), E18), memory, localRpc(chain).client))
  let predicted: Prediction | undefined
  const got = value(
    await preview(swapCall(501n, 1n, 2n, user(3n), E18), memory, localRpc(chain).client, (p) => predicted = p),
  )
  assert.equal(got.stats.rounds, 1)
  assert.equal(outputOf(got.result), quote(reserves(2n, 501n), E18))
  // The prediction used block 500 reserves. If it leaked into the confirmed result this would fail.
  assert.equal(outputOf(value(predicted!.exit)), quote(reserves(2n, 500n), E18))
  assert.notEqual(quote(reserves(2n, 500n), E18), quote(reserves(2n, 501n), E18))
})

test("600 random calls, with traces, match stock while sharing one memory", async () => {
  let seed = 4018
  const next = (n: bigint): bigint => {
    seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0
    return BigInt(seed >>> 8) % n
  }
  const memory = new ForkMemory()
  const statuses = new Set<string>()
  for (let i = 0; i < 600; i++) {
    const block = 1_000n + next(50n)
    const pick = next(12n)
    const base = pick === 0n
      ? chaseCall(block)
      : pick === 1n
      ? sumCall(block)
      : swapCall(block, next(USERS), next(POOLS + 1n), user(next(USERS)), next(3n * E18) + 1n, next(3n) === 0n ? 2n * E18 : 0n)
    const params = { ...base, trace: i % 3 === 0 }
    const expected = value(await stock(params, localRpc(chain).client))
    const actual = value(await preview(params, memory, localRpc(chain).client, undefined, i % 2 === 0))
    assert.deepEqual(comparable(actual.result), comparable(expected), `case ${i}`)
    statuses.add(expected.status)
  }
  assert.deepEqual([...statuses].sort(), ["revert", "success"])
})

test("an access list shortens first use, and a missing or wrong one changes nothing", async () => {
  const params = swapCall(600n, 1n, 2n, user(3n), E18)
  const plain = localRpc(chain)
  const expected = value(await stock(params, plain.client))
  const reads = plain.calls.map((c) => [c.slice(0, c.indexOf(":")), JSON.parse(c.slice(c.indexOf(":") + 1))] as const)
  const good = reads.filter(([m]) => m === "eth_getCode").map(([, [address]]) => ({
    address,
    storageKeys: reads.filter(([m, p]) => m === "eth_getStorageAt" && p[0] === address).map(([, p]) => p[1]),
  }))
  const withList = (reply: unknown): ReplayRpcClient => ({
    request: <T>(method: string, args?: ReadonlyArray<unknown>) =>
      method === "eth_createAccessList" ? Effect.succeed(reply as T) : localRpc(chain).client.request<T>(method, args),
  })
  const replies: ReadonlyArray<[unknown, number]> = [
    [{ accessList: good }, 2],
    [{ accessList: [{ address: addr(ADVERSE), storageKeys: [`0x${"9".repeat(64)}`, "junk"] }, null] }, 3],
    [null, 3],
  ]
  for (const [reply, rounds] of replies) {
    const got = value(await preview(params, new ForkMemory(), withList(reply), undefined, true))
    assert.deepEqual(comparable(got.result), comparable(expected))
    assert.equal(got.stats.rounds, rounds)
  }
  // The local endpoint rejects the method.
  const got = value(await preview(params, new ForkMemory(), localRpc(chain).client, undefined, true))
  assert.deepEqual(comparable(got.result), comparable(expected))
})

test("poisoned memory changes the prediction, never the confirmed result", async () => {
  class Poisoned extends ForkMemory {
    override get(key: string): unknown {
      const real = super.get(key)
      if (real === undefined) return undefined
      if (key.startsWith("eth_getCode")) return "0x60016000fd"
      if (key.startsWith("eth_getStorageAt")) return `0x${"f".repeat(64)}`
      return real
    }
  }
  const memory = new Poisoned()
  for (let block = 700n; block < 712n; block++) {
    const params = swapCall(block, 1n, 2n, user(3n), E18)
    const got = value(await preview(params, memory, localRpc(chain).client))
    assert.equal(outputOf(got.result), quote(reserves(2n, block), E18))
  }
})

test("a read the endpoint cannot answer fails like stock instead of using memory", async () => {
  const memory = new ForkMemory()
  value(await preview(swapCall(500n, 1n, 2n, user(3n), E18), memory, localRpc(chain).client))
  for (const method of ["eth_chainId", "eth_getBlockByNumber", "eth_getCode", "eth_getStorageAt"]) {
    const broken = () => localRpc(chain, (m) => m === method).client
    const params = swapCall(501n, 1n, 2n, user(3n), E18)
    const a = await Effect.runPromise(Effect.flip(await stock(params, broken())))
    const b = await Effect.runPromise(Effect.flip(await preview(params, memory, broken())))
    assert.equal(b._tag, a._tag, method)
  }
})

test("a failed early read that the call does not need is harmless", async () => {
  const memory = new ForkMemory()
  value(await preview(swapCall(500n, 1n, 2n, user(3n), E18), memory, localRpc(chain).client))
  // User 4 cannot pay. The rehearsal still asks for state past the balance check.
  const params = swapCall(501n, 4n, 2n, user(9n), E18)
  const needed = localRpc(chain)
  const expected = value(await stock(params, needed.client))
  const flaky = localRpc(chain, (m, p) => !needed.calls.includes(`${m}:${JSON.stringify(p)}`))
  const got = value(await preview(params, memory, flaky.client))
  assert.ok(flaky.calls.some((c) => !needed.calls.includes(c)), "expected at least one speculative read")
  assert.deepEqual(comparable(got.result), comparable(expected))
  assert.equal(got.result.status, "revert")
})

test("adverse calls stay bounded", async () => {
  const memory = new ForkMemory()
  for (const make of [chaseCall, sumCall, spinCall]) {
    for (const block of [900n, 901n]) {
      const plain = localRpc(chain)
      const expected = value(await stock(make(block), plain.client))
      const early = localRpc(chain)
      const got = value(await preview(make(block), memory, early.client))
      assert.deepEqual(comparable(got.result), comparable(expected))
      assert.ok(early.calls.length <= 2 * plain.calls.length, `${early.calls.length} vs ${plain.calls.length}`)
    }
  }
  assert.equal(chaseCall(1n).to, addr(ADVERSE))
})
