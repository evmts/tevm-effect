import assert from "node:assert/strict"
import { Effect, Layer } from "effect"
import {
  AnvilCommon, TevmCoreLive, getBalance, tevmSnapshot, tevmRevert, tevmSetBalance,
} from "../dist/index.js"
import { ZevmBackendMemory } from "../dist/testing/index.js"

const live = Layer.provideMerge(TevmCoreLive, Layer.merge(AnvilCommon, ZevmBackendMemory))
const addresses = [1, 2, 3].map(n => "0x" + n.toString().padStart(40, "0"))
const count = Number(process.env.STATE_STEPS ?? 4096)
assert(Number.isSafeInteger(count) && count > 0)
let seed = 0xdeadbeef
function random() {
  seed ^= seed << 13
  seed ^= seed >>> 17
  seed ^= seed << 5
  return seed >>> 0
}
await Effect.runPromise(Effect.gen(function* () {
  let balances = addresses.map(() => 0n)
  const stack = []
  const stale = ["0xffffffffffffffff"]
  let next = 1n
  for (let i = 0; i < count; i++) {
    const op = random() % 5
    const index = random() % addresses.length
    if (op < 2) {
      const value = BigInt(random()) << BigInt(random() % 225)
      yield* tevmSetBalance(addresses[index], value)
      balances[index] = value
    } else if (op === 2) {
      const id = yield* tevmSnapshot()
      assert.equal(id, "0x" + (next++).toString(16))
      stack.push({ id, balances: [...balances] })
    } else if (op === 3 && stack.length) {
      const removed = stack.splice(random() % stack.length)
      assert.equal(yield* tevmRevert(removed[0].id), true)
      balances = removed[0].balances
      stale.push(...removed.map(s => s.id))
    } else {
      const id = stale[random() % stale.length]
      const tag = yield* Effect.match(tevmRevert(id), {
        onFailure: e => e._tag, onSuccess: () => "unexpected success",
      })
      assert.equal(tag, "SnapshotNotFoundError")
    }
    for (const [j, address] of addresses.entries()) {
      assert.equal(yield* getBalance(address), balances[j], "step " + i)
    }
  }
}).pipe(Effect.provide(live)))
console.log(count, "state transitions matched, seed 0xdeadbeef")
