// Exercise the built testing export over its public, serialized RPC boundary.
import assert from "node:assert/strict"
import { test } from "node:test"
import { Effect } from "effect"
import { ZevmBackend } from "@tevm/effect"
import { DEFAULT_DEV_ACCOUNTS, ZevmBackendMemory } from "@tevm/effect/testing"

const [from, to, other] = DEFAULT_DEV_ACCOUNTS
const transfer = { from, to, value: "0x2", data: "0xbeef" }

function scenario(title, check) {
  test(title, () => Effect.runPromise(Effect.gen(function* () {
    const backend = yield* ZevmBackend
    const node = yield* backend.createNode({ chainId: 42 })
    let id = 0
    async function rpc(method, ...params) {
      const request = { jsonrpc: "2.0", id: ++id, method, params }
      const response = JSON.parse(await Effect.runPromise(node.rpc(JSON.stringify(request))))
      assert.equal(response.id, request.id)
      if (response.error) throw Object.assign(new Error(response.error.message), response.error)
      return response.result
    }
    async function raw(item) {
      return JSON.parse(await Effect.runPromise(node.rpc(JSON.stringify(item))))
    }
    yield* Effect.promise(() => check(rpc, raw)).pipe(Effect.ensuring(node.close()))
  }).pipe(Effect.scoped, Effect.provide(ZevmBackendMemory))))
}

scenario("manual deployment reserves a distinct nonce and address per transaction", async rpc => {
  await rpc("evm_setAutomine", false)
  const a = await rpc("eth_sendTransaction", { from, data: "0x01" })
  const b = await rpc("eth_sendTransaction", { from, data: "0x02" })
  await rpc("evm_mine")
  const first = await rpc("eth_getTransactionReceipt", a)
  const second = await rpc("eth_getTransactionReceipt", b)
  assert.notEqual(first.contractAddress, second.contractAddress)
  assert.equal(await rpc("eth_getCode", first.contractAddress), "0x01")
  assert.equal(await rpc("eth_getCode", second.contractAddress), "0x02")
  assert.equal((await rpc("eth_getTransactionByHash", b)).nonce, "0x1")
})

scenario("pending counts are sender-specific and dropping releases reservations", async rpc => {
  await rpc("evm_setAutomine", false)
  await rpc("eth_sendTransaction", transfer)
  assert.equal(await rpc("eth_getTransactionCount", from, "latest"), "0x0")
  assert.equal(await rpc("eth_getTransactionCount", from, "pending"), "0x1")
  assert.equal(await rpc("eth_getTransactionCount", other, "pending"), "0x0")
  await rpc("zevm_dropAllTransactions")
  assert.equal(await rpc("eth_getTransactionCount", from, "pending"), "0x0")
})

scenario("a duplicate explicit nonce does not enter the pool", async rpc => {
  await rpc("evm_setAutomine", false)
  const tx = { ...transfer, nonce: "0x0" }
  await rpc("eth_sendTransaction", tx)
  await assert.rejects(rpc("eth_sendTransaction", tx), { code: -32000 })
  assert.equal((await rpc("txpool_status")).pending, "0x1")
})

scenario("an unfunded send cannot credit the recipient or advance the chain", async rpc => {
  await rpc("zevm_setBalance", from, "0x1")
  const before = await rpc("eth_getBalance", to)
  await assert.rejects(rpc("eth_sendTransaction", transfer), { code: -32000 })
  assert.equal(await rpc("eth_getBalance", to), before)
  assert.equal(await rpc("eth_blockNumber"), "0x0")
  assert.equal(await rpc("eth_getTransactionCount", from), "0x0")
})

scenario("pending transactions cannot jointly spend more than the balance", async rpc => {
  await rpc("evm_setAutomine", false)
  await rpc("zevm_setBalance", from, "0x3")
  await rpc("eth_sendTransaction", transfer)
  await assert.rejects(rpc("eth_sendTransaction", transfer), { code: -32000 })
  await rpc("evm_mine")
  assert.equal(await rpc("eth_getBalance", from), "0x1")
})

scenario("a later balance change cannot create funds during mining", async rpc => {
  await rpc("evm_setAutomine", false)
  const before = await rpc("eth_getBalance", to)
  const bad = await rpc("eth_sendTransaction", transfer)
  const good = await rpc("eth_sendTransaction", { from: other, to, value: "0x0" })
  await rpc("zevm_setBalance", from, "0x0")
  await rpc("evm_mine")
  assert.equal(await rpc("eth_getBalance", to), before)
  assert.equal(await rpc("eth_getTransactionReceipt", bad), null)
  const block = await rpc("eth_getBlockByNumber", "latest", false)
  assert.deepEqual(block.transactions, [good])
  const receipt = await rpc("eth_getTransactionReceipt", good)
  assert.equal(receipt.blockHash, block.hash)
  assert.equal(receipt.transactionIndex, "0x0")
})

scenario("revert restores the exact pending queue and discards later submissions", async rpc => {
  await rpc("evm_setAutomine", false)
  const kept = await rpc("eth_sendTransaction", transfer)
  const id = await rpc("evm_snapshot")
  await rpc("evm_mine")
  const discarded = await rpc("eth_sendTransaction", { from: other, to })
  assert.equal(await rpc("evm_revert", id), true)
  await rpc("evm_mine")
  assert.equal((await rpc("eth_getTransactionReceipt", kept))?.status, "0x1")
  assert.equal(await rpc("eth_getTransactionReceipt", discarded), null)
})

scenario("revert restores interval, chain, header and next-block controls", async rpc => {
  await rpc("zevm_setIntervalMining", "0x7")
  await rpc("zevm_setNextBlockTimestamp", "0x77777777")
  const id = await rpc("zevm_snapshot")
  await rpc("zevm_setIntervalMining", "0x9")
  await rpc("zevm_setChainId", "0x1")
  await rpc("zevm_setCoinbase", other)
  await rpc("zevm_setBlockGasLimit", "0x12345")
  await rpc("evm_mine")
  await rpc("zevm_revert", id)
  assert.equal(await rpc("eth_chainId"), "0x2a")
  assert.equal(await rpc("zevm_getIntervalMining"), "0x7")
  await rpc("evm_mine")
  const block = await rpc("eth_getBlockByNumber", "latest", false)
  assert.equal(block.timestamp, "0x77777777")
  assert.equal(block.miner, from)
  assert.equal(block.gasLimit, "0x1c9c380")
})

scenario("reset clears old receipts, logs and transaction lookups after regrowth", async rpc => {
  const hash = await rpc("eth_sendTransaction", transfer)
  await rpc("hardhat_reset")
  await rpc("evm_mine")
  assert.equal(await rpc("eth_getTransactionReceipt", hash), null)
  assert.equal(await rpc("eth_getTransactionByHash", hash), null)
  assert.deepEqual(await rpc("eth_getLogs", { fromBlock: "earliest" }), [])
})

scenario("reset restores initial funding and controls without reusing snapshot ids", async rpc => {
  const before = await rpc("eth_getBalance", from)
  const id = await rpc("evm_snapshot")
  await rpc("zevm_setBalance", from, "0x3")
  await rpc("zevm_setCode", other, "0x01")
  await rpc("zevm_setChainId", "0x1")
  await rpc("evm_setAutomine", false)
  await rpc("zevm_reset", { url: "https://example.invalid", blockNumber: "0x4" })
  assert.equal(await rpc("eth_getBalance", from), before)
  assert.equal(await rpc("eth_getCode", other), "0x")
  assert.equal(await rpc("eth_chainId"), "0x2a")
  assert.equal(await rpc("zevm_getAutomine"), true)
  assert.equal((await rpc("zevm_metadata")).forkBlockNumber, "0x4")
  assert.notEqual(await rpc("evm_snapshot"), id)
  assert.equal(await rpc("evm_revert", id), false)
})

scenario("topic alternatives match by position and require the indexed position", async rpc => {
  await rpc("eth_sendTransaction", transfer)
  const [log] = await rpc("eth_getLogs", {})
  const otherTopic = "0x" + "00".repeat(32)
  assert.deepEqual(await rpc("eth_getLogs", { topics: [otherTopic] }), [])
  assert.deepEqual(await rpc("eth_getLogs", { topics: [[otherTopic, log.topics[0]]] }), [log])
  assert.deepEqual(await rpc("eth_getLogs", { topics: [null, null] }), [])
})

scenario("block hash selects exactly the requested height and excludes ranges", async rpc => {
  await rpc("eth_sendTransaction", transfer)
  const [first] = await rpc("eth_getLogs", {})
  await rpc("eth_sendTransaction", transfer)
  const filter = { blockHash: first.blockHash }
  assert.deepEqual(await rpc("eth_getLogs", filter), [first])
  await assert.rejects(rpc("eth_getLogs", { ...filter, fromBlock: "earliest" }), { code: -32602 })
})

scenario("a future lower bound never falls back to genesis", async rpc => {
  await rpc("eth_sendTransaction", transfer)
  assert.deepEqual(await rpc("eth_getLogs", { fromBlock: "0x2" }), [])
  assert.equal((await rpc("eth_getLogs", { fromBlock: "0x1", toBlock: "0xffff" })).length, 1)
})

scenario("a future nonce waits until its gap closes, then mines in nonce order", async rpc => {
  await rpc("evm_setAutomine", false)
  const future = await rpc("eth_sendTransaction", { ...transfer, nonce: "0x1" })
  assert.deepEqual(await rpc("txpool_status"), { pending: "0x0", queued: "0x1" })
  await rpc("evm_mine")
  assert.equal(await rpc("eth_getTransactionReceipt", future), null)
  const first = await rpc("eth_sendTransaction", transfer)
  assert.deepEqual(await rpc("txpool_status"), { pending: "0x2", queued: "0x0" })
  await rpc("evm_mine")
  assert.deepEqual((await rpc("eth_getBlockByNumber", "latest", false)).transactions, [first, future])
})

scenario("log indexes advance within a block and restart at the next block", async rpc => {
  await rpc("evm_setAutomine", false)
  await rpc("eth_sendTransaction", transfer)
  await rpc("eth_sendTransaction", transfer)
  await rpc("evm_mine")
  const hash = await rpc("eth_sendTransaction", transfer)
  await rpc("evm_mine")
  const logs = await rpc("eth_getLogs", { fromBlock: "earliest" })
  assert.deepEqual(logs.map(log => log.logIndex), ["0x0", "0x1", "0x0"])
  assert.deepEqual((await rpc("eth_getTransactionReceipt", hash)).logs, [logs[2]])
})

scenario("raising a sender nonce releases stale value reservations and preserves other senders", async rpc => {
  await rpc("evm_setAutomine", false)
  await rpc("zevm_setBalance", from, "0x3")
  await rpc("eth_sendTransaction", transfer)
  await rpc("eth_sendTransaction", { ...transfer, from: other })
  await rpc("zevm_setNonce", from, "0x1")
  await rpc("eth_sendTransaction", transfer)
  assert.deepEqual(await rpc("txpool_status"), { pending: "0x2", queued: "0x0" })
})

scenario("loading higher nonces prunes stale entries before the next send", async rpc => {
  await rpc("evm_setAutomine", false)
  await rpc("zevm_setBalance", from, "0x3")
  await rpc("zevm_setNonce", from, "0x2")
  const state = await rpc("zevm_dumpState")
  await rpc("zevm_setNonce", from, "0x1")
  await rpc("eth_sendTransaction", transfer)
  await rpc("zevm_loadState", state)
  assert.equal((await rpc("txpool_status")).queued, "0x0")
  await rpc("eth_sendTransaction", transfer)
  assert.equal(await rpc("eth_getTransactionCount", from, "pending"), "0x3")
})

scenario("nested rollback discards descendant ids, account edits and mined history", async rpc => {
  const before = await rpc("eth_getBalance", to)
  const outer = await rpc("evm_snapshot")
  const hash = await rpc("eth_sendTransaction", transfer)
  await rpc("zevm_setCode", other, "0x01")
  const inner = await rpc("evm_snapshot")
  await rpc("eth_sendTransaction", transfer)
  assert.equal(await rpc("evm_revert", outer), true)
  assert.equal(await rpc("eth_getBalance", to), before)
  assert.equal(await rpc("eth_getTransactionCount", from), "0x0")
  assert.equal(await rpc("eth_getCode", other), "0x")
  assert.equal(await rpc("eth_getTransactionReceipt", hash), null)
  assert.deepEqual(await rpc("eth_getLogs", { fromBlock: "earliest" }), [])
  assert.equal(await rpc("evm_revert", inner), false)
})

// Wire-level checks include invalid members, ordinary calls and notifications in one batch.
const invalid = { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request" } }
const mine = { jsonrpc: "2.0", method: "evm_mine" }
for (const [label, item] of Object.entries({
  null: null,
  boolean: false,
  number: 0,
  string: "read",
  "missing version": { method: "evm_mine" },
  "wrong version": { ...mine, jsonrpc: "1.0" },
  "array id": { ...mine, id: [] },
  "non-string method": { ...mine, method: 1 },
})) {
  scenario("invalid " + label + " never mines a block", async (rpc, raw) => {
    assert.deepEqual(await raw(item), invalid)
    assert.equal(await rpc("eth_blockNumber"), "0x0")
  })
}

scenario("mixed batches isolate invalid members without losing valid neighbors", async (rpc, raw) => {
  const height = { jsonrpc: "2.0", method: "eth_blockNumber" }
  const responses = await raw([{ ...height, id: "left" }, null, mine, [], { ...height, id: null }])
  assert.deepEqual(responses, [
    { jsonrpc: "2.0", id: "left", result: "0x0" }, invalid, invalid,
    { jsonrpc: "2.0", id: null, result: "0x1" },
  ])
  assert.equal(await rpc("eth_blockNumber"), "0x1")
})

scenario("a transfer preserves both parent balances and creates a new recipient at its height", async rpc => {
  const target = "0x" + "11".repeat(20)
  const before = BigInt(await rpc("eth_getBalance", from))
  await rpc("eth_sendTransaction", { ...transfer, to: target })
  assert.equal(BigInt(await rpc("eth_getBalance", from, "earliest")), before)
  assert.equal(BigInt(await rpc("eth_getBalance", from, "0x1")), before - 2n)
  assert.equal(await rpc("eth_getBalance", target, "0x0"), "0x0")
  assert.equal(await rpc("eth_getBalance", target, "latest"), "0x2")
})

scenario("rollback discards old balance history before reusing a height", async rpc => {
  await rpc("zevm_setBalance", from, "0x9")
  await rpc("evm_mine")
  const snap = await rpc("evm_snapshot")
  await rpc("zevm_setBalance", from, "0x7")
  await rpc("evm_mine", "0x2")
  await rpc("evm_revert", snap)
  await rpc("evm_mine", "0x2")
  await rpc("zevm_addBalance", from, "0x1")
  for (const block of ["0x0", "0x1", "0x2"]) assert.equal(await rpc("eth_getBalance", from, block), "0x9")
  assert.equal(await rpc("eth_getBalance", from, "0x3"), "0xa")
})

scenario("a state load replaces balances at the head without rewriting its parent", async rpc => {
  await rpc("zevm_setBalance", from, "0x5")
  const dump = await rpc("zevm_dumpState")
  await rpc("zevm_setBalance", from, "0x6")
  const removed = "0x" + "22".repeat(20)
  await rpc("zevm_setBalance", removed, "0xf")
  await rpc("evm_mine")
  await rpc("zevm_loadState", dump)
  await rpc("evm_mine")
  assert.equal(await rpc("eth_getBalance", from, "0x0"), "0x6")
  assert.equal(await rpc("eth_getBalance", from, "0x1"), "0x5")
  assert.equal(await rpc("eth_getBalance", removed, "0x0"), "0xf")
  assert.equal(await rpc("eth_getBalance", removed, "0x1"), "0x0")
})

scenario("reset drops archived balances and future heights cannot return latest", async rpc => {
  const before = await rpc("eth_getBalance", from)
  await rpc("zevm_setBalance", from, "0x1")
  await rpc("evm_mine")
  await rpc("zevm_reset")
  await rpc("evm_mine")
  assert.equal(await rpc("eth_getBalance", from, "earliest"), before)
  await assert.rejects(rpc("eth_getBalance", from, "0x2"), { code: -32000 })
})

scenario("deterministic balance edits match the independent history at every height", async rpc => {
  const expected = []
  let balance = 1n
  await rpc("zevm_setBalance", from, "0x1")
  for (let i = 0; i < 128; i++) {
    if (i % 3) {
      balance += BigInt(i * 7)
      await rpc("zevm_addBalance", from, "0x" + (i * 7).toString(16))
    }
    expected.push(balance)
    await rpc("evm_mine")
  }
  for (let i = 127; i >= 0; i--) {
    assert.equal(BigInt(await rpc("eth_getBalance", from, "0x" + i.toString(16))), expected[i])
  }
})

scenario("invalid positional parameters cannot trigger mining", async (rpc, raw) => {
  assert.equal((await raw({ ...mine, id: 1, params: "bad" })).error.code, -32602)
  assert.equal(await raw({ ...mine, params: null }), null)
  assert.equal(await rpc("eth_blockNumber"), "0x0")
})

for (const method of ["zevm_setStorageAt", "anvil_setStorageAt", "hardhat_setStorageAt"]) {
  scenario(method + " uses the same slot for short, padded and mixed-case keys", async rpc => {
    const padded = "0x" + "ab".padStart(64, "0")
    const first = "0x" + "11".repeat(32)
    const second = "0x" + "22".repeat(32)
    await rpc(method, from, "0xAb", first)
    assert.equal(await rpc("eth_getStorageAt", from, padded), first)
    await rpc(method, from, padded, second)
    assert.equal(await rpc("eth_getStorageAt", from, "0x0AB"), second)
    assert.equal(await rpc("eth_getStorageAt", from, "0xac"), "0x" + "00".repeat(32))
    assert.equal(await rpc("eth_getStorageAt", to, padded), "0x" + "00".repeat(32))
  })
}

scenario("legacy state imports normalize storage keys and preserve full-width slots", async rpc => {
  const dump = JSON.parse(Buffer.from((await rpc("anvil_dumpState")).slice(2), "hex").toString())
  const high = "0x" + "ff".repeat(32)
  const low = "0x" + "00".repeat(32)
  dump.accounts[from.toLowerCase()].storage = { "0x0": high, [high]: low }
  await rpc("anvil_loadState", "0x" + Buffer.from(JSON.stringify(dump)).toString("hex"))
  assert.equal(await rpc("eth_getStorageAt", from, low), high)
  await rpc("anvil_setStorageAt", from, high, high)
  assert.equal(await rpc("eth_getStorageAt", from, high), high)
  const saved = JSON.parse(Buffer.from((await rpc("zevm_dumpState")).slice(2), "hex").toString())
  assert.deepEqual(saved.accounts[from.toLowerCase()].storage, { [low]: high, [high]: high })
})

scenario("full and light block lookups agree with receipts in settlement order", async rpc => {
  await rpc("evm_setAutomine", false)
  const later = await rpc("eth_sendTransaction", { ...transfer, nonce: "0x1" })
  const first = await rpc("eth_sendTransaction", transfer)
  await rpc("evm_mine")
  const light = await rpc("eth_getBlockByNumber", "latest", false)
  const full = await rpc("eth_getBlockByHash", light.hash, true)
  const receipts = await rpc("eth_getBlockReceipts", light.hash)
  assert.deepEqual(full.transactions.map(tx => tx.hash), [first, later])
  assert.deepEqual(receipts.map(receipt => receipt.transactionHash), light.transactions)
  assert.deepEqual(receipts, await rpc("eth_getBlockReceipts", light.number))
  assert.deepEqual(receipts.map(receipt => receipt.transactionIndex), ["0x0", "0x1"])
})

scenario("a mined empty block and an absent block have distinct receipt results", async rpc => {
  await rpc("evm_mine")
  assert.deepEqual(await rpc("eth_getBlockReceipts", "latest"), [])
  assert.equal(await rpc("eth_getBlockReceipts", "0x" + "ff".repeat(32)), null)
})

scenario("detailed mining consumes the timestamp override once and links every header", async rpc => {
  await rpc("zevm_setNextBlockTimestamp", "0x77777777")
  const headers = await rpc("zevm_mineDetailed", "0x3", "0x5")
  assert.deepEqual(headers.map(h => h.timestamp), ["0x77777777", "0x7777777c", "0x77777781"])
  let parent = await rpc("eth_getBlockByNumber", "0x0", false)
  for (const header of headers) {
    const block = await rpc("eth_getBlockByHash", header.hash, false)
    assert.equal(block.parentHash, parent.hash)
    assert.equal(block.number, header.number)
    assert.equal(block.timestamp, header.timestamp)
    parent = block
  }
})

scenario("time increases accumulate once and leave the subsequent block step unchanged", async rpc => {
  const genesis = await rpc("eth_getBlockByNumber", "0x0", false)
  await rpc("evm_increaseTime", "0x3")
  await rpc("evm_increaseTime", "0x7")
  const [a, b] = await rpc("zevm_mineDetailed", "0x2", "0x2")
  assert.equal(BigInt(a.timestamp) - BigInt(genesis.timestamp), 12n)
  assert.equal(BigInt(b.timestamp) - BigInt(a.timestamp), 2n)
})

scenario("rollback restores storage and removes slots created on the discarded branch", async rpc => {
  const before = "0x" + "11".repeat(32)
  const after = "0x" + "22".repeat(32)
  await rpc("zevm_setStorageAt", from, "0x1", before)
  const snapshot = await rpc("evm_snapshot")
  await rpc("zevm_setStorageAt", from, "0x1", after)
  await rpc("zevm_setStorageAt", from, "0x2", after)
  await rpc("evm_mine")
  assert.equal(await rpc("evm_revert", snapshot), true)
  assert.equal(await rpc("eth_getStorageAt", from, "0x1"), before)
  assert.equal(await rpc("eth_getStorageAt", from, "0x2"), "0x" + "00".repeat(32))
})

scenario("a self transfer spends one nonce without moving funds", async rpc => {
  const before = await rpc("eth_getBalance", from)
  const hash = await rpc("eth_sendTransaction", { ...transfer, to: from })
  assert.equal((await rpc("eth_getTransactionReceipt", hash)).status, "0x1")
  assert.equal(await rpc("eth_getBalance", from), before)
  assert.equal(await rpc("eth_getTransactionCount", from), "0x1")
})

scenario("a malformed amount leaves the pending nonce available for the next valid transfer", async rpc => {
  await rpc("evm_setAutomine", false)
  await assert.rejects(rpc("eth_sendTransaction", { ...transfer, value: "not-a-quantity" }), { code: -32602 })
  assert.deepEqual(await rpc("txpool_status"), { pending: "0x0", queued: "0x0" })
  const hash = await rpc("eth_sendTransaction", transfer)
  await rpc("evm_mine")
  assert.equal((await rpc("eth_getTransactionByHash", hash)).nonce, "0x0")
})

scenario("batch method failures keep neighboring effects and preserve distinct string and numeric ids", async (rpc, raw) => {
  const read = { jsonrpc: "2.0", method: "eth_blockNumber" }
  const replies = await raw([
    { ...read, id: 0 },
    { ...read, id: "missing", method: "unimplemented_method" },
    mine,
    { ...read, id: "0" },
  ])
  assert.deepEqual(replies.map(item => item.id), [0, "missing", "0"])
  assert.equal(replies[0].result, "0x0")
  assert.equal(replies[1].error.code, -32601)
  assert.equal(replies[2].result, await rpc("eth_blockNumber"))
  assert.equal(replies[2].result, "0x1")
})
