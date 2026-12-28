import assert from "node:assert/strict"
import { Effect, Layer } from "effect"
import {
  AnvilCommon, TevmCoreLive, Transport, getBalance, getTransactionCount, tevmSnapshot, tevmRevert, tevmSetBalance,
  sendTransaction, tevmMine, tevmSetAutomine, tevmGetAutomine,
} from "../dist/index.js"
import { DEFAULT_DEV_ACCOUNTS, ZevmBackendMemory } from "../dist/testing/index.js"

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

// Use a separate node so the original balance/ID sequence and seed stay reproducible.
// The model only observes transaction hashes as opaque IDs. Queue contents, settlement,
// account balances, mined heights and transaction positions are computed independently.
const sender = DEFAULT_DEV_ACCOUNTS[0]
const recipient = addresses[0]
const budget = BigInt(count + 1) * 100n
const quantity = n => "0x" + n.toString(16)
const genesis = () => ({
  sent: 0n, nonce: 0, pending: [], blocks: [[]], receipts: new Map(), auto: false,
})

function mined(model) {
  const receipts = new Map(model.receipts)
  let sent = model.sent
  const height = model.blocks.length
  const hashes = model.pending.map(({ hash, value }, index) => {
    receipts.set(hash, { blockNumber: quantity(height), transactionIndex: quantity(index) })
    sent += value
    return hash
  })
  return {
    ...model, sent, nonce: model.nonce + hashes.length, pending: [],
    receipts, blocks: [...model.blocks, hashes],
  }
}

function* checkChain(rpc, model, probe, step) {
  const at = "transaction step " + step
  const height = model.blocks.length - 1
  assert.equal(yield* rpc("eth_blockNumber"), quantity(height), at)
  assert.equal(yield* tevmGetAutomine(), model.auto, at)
  assert.equal(yield* getBalance(sender), budget - model.sent, at)
  assert.equal(yield* getBalance(recipient), model.sent, at)
  assert.equal(yield* getTransactionCount(sender), BigInt(model.nonce), at)
  assert.equal(yield* getTransactionCount(sender, "pending"), BigInt(model.nonce + model.pending.length), at)
  const status = yield* rpc("txpool_status")
  assert.equal(status.pending, quantity(model.pending.length), at)
  const head = yield* rpc("eth_getBlockByNumber", ["latest", false])
  assert.deepEqual(head.transactions, model.blocks[height], at)
  if (probe === undefined) return
  const receipt = yield* rpc("eth_getTransactionReceipt", [probe])
  const expected = model.receipts.get(probe)
  if (expected === undefined) assert.equal(receipt, null, at)
  else {
    assert.equal(receipt.transactionHash, probe, at)
    assert.equal(receipt.blockNumber, expected.blockNumber, at)
    assert.equal(receipt.transactionIndex, expected.transactionIndex, at)
  }
}

seed = 0x51a7e
await Effect.runPromise(Effect.gen(function* () {
  const transport = yield* Transport
  const rpc = (method, params = []) => transport.request(method, params)
  yield* tevmSetBalance(sender, budget)
  yield* tevmSetAutomine(false)
  let model = genesis()
  const stack = []
  const observed = []
  // Always exercise two pending transfers, settlement, rollback and a second settlement.
  const prefix = [0, 0, 3, 2, 4, 2, 3, 5, 1, 4]
  for (let i = 0; i < count; i++) {
    const op = prefix[i] ?? random() % 7
    let probe = observed.length ? observed[random() % observed.length] : undefined
    if (op < 2) {
      const value = BigInt(1 + random() % 99)
      const hash = yield* sendTransaction({ from: sender, to: recipient, value })
      observed.push(hash)
      probe = hash
      model = { ...model, pending: [...model.pending, { hash, value }] }
      if (model.auto) model = mined(model)
    } else if (op === 2) {
      probe = model.pending.at(-1)?.hash ?? probe
      yield* tevmMine()
      model = mined(model)
    } else if (op === 3) {
      stack.push({ id: yield* tevmSnapshot(), model })
    } else if (op === 4 && stack.length) {
      const [snapshot] = stack.splice(random() % stack.length)
      probe = model.blocks.at(-1).at(-1) ?? probe
      assert.equal(yield* tevmRevert(snapshot.id), true)
      model = snapshot.model
    } else if (op === 5) {
      model = { ...model, auto: !model.auto }
      yield* tevmSetAutomine(model.auto)
    } else {
      yield* rpc("zevm_dropAllTransactions")
      model = { ...model, pending: [] }
    }
    yield* checkChain(rpc, model, probe, i)
  }
}).pipe(Effect.provide(live)))
console.log(count, "transaction transitions matched, seed 0x51a7e")
