import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Common, makeCommonLayer, withFork, SubscriptionManager, SubscriptionManagerLive, blockStream, transactionStream, accountBalanceStream, testTransport, TransportError, withTransportCache, AnvilCommon, Evm, EvmLive, HttpTransport, Transport, ZevmBackend } from '@tevm/effect'
import { toVoltaireTransport } from '@tevm/effect/voltaire'
import { Deferred, Effect, Layer, Stream } from 'effect'
import { FetchHttpClient } from 'effect/http'

// Exercise the public layers after compilation. Effect defects must fail the test,
// even when the call is expected to return a typed error.
function run(program, layer) {
  return Effect.runPromise(Effect.match(Effect.provide(program, layer), {
    onFailure: error => ({ error }),
    onSuccess: result => ({ result }),
  }))
}

const ok = (q, result) => ({ jsonrpc: '2.0', id: q.id, result })
const missing = q => ({ jsonrpc: '2.0', id: q.id, error: { code: -32601, message: 'missing' } })

function engine(reply) {
  const backend = Layer.succeed(ZevmBackend, {
    createNode: () => Effect.succeed({
      rpc: raw => Effect.sync(() => {
        const q = JSON.parse(raw)
        if (q.method === 'zevm_setAutomine') return JSON.stringify(ok(q, true))
        return JSON.stringify(reply(q)) ?? null
      }),
      close: () => Effect.void,
    }),
  })
  return Layer.provide(EvmLive, Layer.merge(AnvilCommon, backend))
}

function http(reply) {
  const fetch = async (url, init) => {
    const q = await new Request(url, init).json()
    const body = JSON.stringify(reply(q))
    return body === undefined ? new Response(null, { status: 204 }) : new Response(body)
  }
  const client = Layer.provide(FetchHttpClient.layer, Layer.succeed(FetchHttpClient.Fetch, fetch))
  return Layer.provide(HttpTransport('https://rpc.invalid'), client)
}

for (const [name, service, layer] of [['engine', Evm, engine], ['http', Transport, http]]) {
  const request = reply => run(Effect.flatMap(service, s => s.request('read')), layer(reply))
  for (const [label, reply] of Object.entries({
    'JSON null': () => null,
    'no outcome': q => ({ jsonrpc: '2.0', id: q.id }),
    'null error': q => ({ jsonrpc: '2.0', id: q.id, error: null }),
    'invalid error code': q => ({ ...missing(q), error: { code: 'bad', message: 'missing' } }),
    'missing message': q => ({ ...missing(q), error: { code: -32601 } }),
    'both outcomes': q => ({ ...missing(q), result: null }),
    'wrong version': q => ({ ...ok(q, 1), jsonrpc: '1.0' }),
    'another request': q => ok({ id: q.id + 1 }, 1),
  })) {
    test(name + ' rejects ' + label, async () => {
      const { error } = await request(reply)
      assert.equal(error?._tag, name === 'http' ? 'TransportError' : 'JsonRpcParseError')
      if (name === 'http') {
        assert.equal(error.method, 'read')
        assert.equal(error.code, -32700)
      }
    })
  }
  test(name + ' preserves null results and real method errors', async () => {
    assert.deepEqual(await request(q => ok(q, null)), { result: null })
    const { error } = await request(missing)
    assert.equal(error.method, 'read')
    assert.equal(error._tag, name === 'http' ? 'TransportError' : 'JsonRpcMethodNotFoundError')
  })
}

const calls = [{ method: 'first' }, { method: 'second' }]
for (const name of ['engine', 'voltaire']) {
  const batch = reply => name === 'engine'
    ? run(Effect.flatMap(Evm, evm => evm.batch(calls)), engine(reply))
    : run(Effect.flatMap(toVoltaireTransport(), vt => vt.requestBatch(calls)), http(reply))
  test(name + ' restores request order and matches method errors by id', async () => {
    const { result } = await batch(([a, b]) => [missing(b), ok(a, 42)])
    assert.equal(result[0][name === 'engine' ? 'result' : 'value'], 42)
    assert.equal(result[1].error.method, 'second')
    if (name === 'engine') assert.deepEqual(result.map(item => item.id), [2, 3])
  })
  for (const [label, reply] of Object.entries({
    empty: () => undefined,
    incomplete: ([a]) => [ok(a, 1)],
    duplicate: ([a]) => [ok(a, 1), ok(a, 2)],
    foreign: ([a, b]) => [ok(a, 1), ok({ id: b.id + 1 }, 2)],
    malformed: ([a]) => [ok(a, 1), null],
    'string id': ([a, b]) => [ok(a, 1), ok({ id: String(b.id) }, 2)],
  })) {
    test(name + ' rejects ' + label + ' batch', async () => {
      const { error } = await batch(reply)
      assert.equal(error?._tag, name === 'engine' ? 'JsonRpcParseError' : 'TransportError')
      if (name === 'voltaire') assert.equal(error.code, -32700)
    })
  }
}

function* orders(xs) {
  if (!xs.length) yield []
  for (const x of xs) {
    for (const tail of orders(xs.filter(y => y !== x))) yield [x, ...tail]
  }
}

for (const name of ['engine', 'voltaire']) {
  test(name + ' matches every permutation of five mixed responses across consecutive batches', async () => {
    const requests = Array.from({ length: 5 }, (_, i) => ({ method: 'method' + i }))
    let order
    const reply = queries => order.map(i => i % 2 ? missing(queries[i]) : ok(queries[i], i))
    const program = Effect.gen(function* () {
      const service = name === 'engine' ? yield* Evm : yield* toVoltaireTransport()
      let count = 0
      for (order of orders([0, 1, 2, 3, 4])) {
        const results = yield* (name === 'engine' ? service.batch(requests) : service.requestBatch(requests))
        assert.equal(results.length, requests.length)
        results.forEach((item, i) => {
          if (name === 'engine') assert.equal(item.id, count * 5 + 2 + i)
          if (i % 2) assert.equal(item.error.method, requests[i].method)
          else assert.equal(item[name === 'engine' ? 'result' : 'value'], i)
        })
        count++
      }
      return count
    })
    assert.deepEqual(await run(program, name === 'engine' ? engine(reply) : http(reply)), { result: 120 })
  })
}

test('balance backfill pins every read and deduplicates consecutive equal values', async () => {
  const selectors = []
  const values = { '0x0': '0x1', '0x1': '0x3', '0x2': '0x3', '0x3': '0x1', latest: '0x9' }
  const transport = testTransport((method, params) => Effect.sync(() => {
    if (method === 'eth_blockNumber') return '0x3'
    if (method === 'eth_getBlockByNumber') return { number: params[0] }
    assert.equal(method, 'eth_getBalance')
    selectors.push(params[1])
    return values[params[1]]
  }))
  const stream = accountBalanceStream('0x' + '12'.repeat(20), { fromBlock: 0n, toBlock: 3n })
  const { result } = await run(Stream.runCollect(stream), transport)
  assert.deepEqual(selectors, ['0x0', '0x1', '0x2', '0x3'])
  assert.deepEqual(result, [
    { blockNumber: 0n, balance: 1n },
    { blockNumber: 1n, balance: 3n },
    { blockNumber: 3n, balance: 1n },
  ])
})

test('only one cancellation succeeds while a poll finalizer is still running', async () => {
  let starts = 0
  let stops = 0
  const pending = testTransport(() => Effect.gen(function* () {
    starts++
    yield* Effect.ensuring(Effect.never, Effect.gen(function* () {
      yield* Effect.yieldNow
      stops++
    }))
  }))
  const workload = Effect.gen(function* () {
    const subs = yield* SubscriptionManager
    const id = yield* subs.subscribeNewHeads()
    yield* Effect.yieldNow
    const cancelled = yield* Effect.all(Array.from({ length: 10 }, () => subs.unsubscribe(id)), { concurrency: 'unbounded' })
    assert.equal(cancelled.filter(Boolean).length, 1)
    assert.deepEqual(yield* subs.activeIds(), [])
    yield* subs.subscribeLogs()
    yield* Effect.yieldNow
  })
  await Effect.runPromise(Effect.provide(workload, Layer.provide(SubscriptionManagerLive, pending)))
  assert.equal(starts, 2)
  assert.equal(stops, 2)
})

const HASH = '0x' + '11'.repeat(32)
const BLOCK_A = '0x' + 'aa'.repeat(32)
const BLOCK_B = '0x' + 'bb'.repeat(32)
const TX = 'eth_getTransactionByHash'
const RECEIPT = 'eth_getTransactionReceipt'

const pendingTx = () => ({
  hash: HASH, blockHash: null, blockNumber: null, transactionIndex: null,
})
const minedTx = (blockHash = BLOCK_A) => ({
  hash: HASH, blockHash, blockNumber: '0x1', transactionIndex: '0x0',
})
const receipt = (blockHash = BLOCK_A) => ({
  transactionHash: HASH, blockHash, blockNumber: '0x1',
  transactionIndex: '0x0', status: '0x1',
})

// `state` is the remote node. Editing it directly simulates an external change.
// The whole scenario runs under one provide, so it shares one cache.
function scenario(options, initial, body) {
  const state = { ...initial }
  const calls = []
  const inner = Layer.succeed(Transport, {
    request: method => Effect.sync(() => {
      calls.push(method)
      return state[method] ?? null
    }),
    rpc: () => Effect.die(new Error('unexpected raw rpc')),
  })
  const layer = Layer.provide(withTransportCache(options), inner)
  const count = method => calls.filter(m => m === method).length
  const program = Effect.flatMap(Transport, transport =>
    Effect.gen(function* () {
      yield* body({
        state,
        count,
        read: method => transport.request(method, [HASH]),
        send: method => transport.request(method, []),
      })
    }))
  return Effect.runPromise(Effect.provide(program, layer))
}

test('pending transaction is refetched after external mining, then cached', () =>
  scenario({}, { [TX]: pendingTx() }, function* ({ state, count, read }) {
    assert.deepEqual(yield* read(TX), pendingTx())

    state[TX] = minedTx() // No mutation passes through this transport.
    assert.deepEqual(yield* read(TX), minedTx())
    assert.deepEqual(yield* read(TX), minedTx())
    assert.equal(count(TX), 2)
  }))

for (const [method, value] of [[TX, minedTx()], [RECEIPT, receipt()]]) {
  test(`${method}: null is not cached, confirmed result is`, () =>
    scenario({}, {}, function* ({ state, count, read }) {
      assert.equal(yield* read(method), null)
      assert.equal(yield* read(method), null)
      assert.equal(count(method), 2)

      state[method] = value
      assert.deepEqual(yield* read(method), value)
      assert.deepEqual(yield* read(method), value)
      assert.equal(count(method), 3)
    }))
}

test('maxEntries: 0 disables caching for every cacheable read', () =>
  scenario(
    { maxEntries: 0 },
    { [TX]: minedTx(), [RECEIPT]: receipt(), eth_chainId: '0x1' },
    function* ({ count, read }) {
      for (const method of [TX, RECEIPT, 'eth_chainId']) {
        yield* read(method)
        yield* read(method)
        assert.equal(count(method), 2, method)
      }
    },
  ))

for (const mutation of ['eth_sendRawTransaction', 'evm_mine', 'anvil_reorg']) {
  test(`${mutation} invalidates confirmed transactions and receipts`, () =>
    scenario(
      {},
      { [TX]: minedTx(), [RECEIPT]: receipt(), [mutation]: '0x1' },
      function* ({ state, count, read, send }) {
        yield* read(TX)
        yield* read(RECEIPT)
        state[TX] = minedTx(BLOCK_B)
        state[RECEIPT] = receipt(BLOCK_B)

        // Still cached, which proves the mutation causes the refetch.
        assert.equal((yield* read(TX)).blockHash, BLOCK_A)
        assert.equal((yield* read(RECEIPT)).blockHash, BLOCK_A)

        assert.equal(yield* send(mutation), '0x1')
        assert.equal((yield* read(TX)).blockHash, BLOCK_B)
        assert.equal((yield* read(RECEIPT)).blockHash, BLOCK_B)
        assert.equal(count(TX), 2)
        assert.equal(count(RECEIPT), 2)
        assert.equal(count(mutation), 1)
      },
    ))
}

test('evm_revert exposes null instead of stale confirmed results', () =>
  scenario(
    {},
    { [TX]: minedTx(), [RECEIPT]: receipt(), evm_revert: true },
    function* ({ state, read, send }) {
      yield* read(TX)
      yield* read(RECEIPT)
      state[TX] = null
      state[RECEIPT] = null

      assert.equal(yield* send('evm_revert'), true)
      assert.equal(yield* read(TX), null)
      assert.equal(yield* read(RECEIPT), null)
    },
  ))

const invalidations = {
  'request mutation': t => t.request('evm_mine'),
  'raw rpc': t => t.rpc(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'evm_mine', params: [] })),
}

for (const [name, invalidate] of Object.entries(invalidations)) {
  for (const first of ['read', 'mutation']) {
    test(`cache discards a stale read overlapping a ${name} when the ${first} starts first`, async () => {
      const barrier = () => Effect.runPromise(Deferred.make())
      const readStarted = await barrier()
      const mutationStarted = await barrier()
      const releaseRead = await barrier()
      let value = 'before'
      let reads = 0

      const inner = testTransport(method => Effect.gen(function* () {
        if (method === 'evm_mine') {
          yield* Deferred.succeed(mutationStarted, undefined)
          yield* Deferred.await(readStarted)
          value = 'after'
          return true
        }
        reads++
        const snapshot = value
        yield* Deferred.succeed(readStarted, undefined)
        yield* Deferred.await(releaseRead)
        return snapshot
      }))

      const program = Effect.gen(function* () {
        const transport = yield* Transport
        const read = () => transport.request('net_version')

        const [inFlight] = yield* Effect.all([
          Effect.gen(function* () {
            if (first === 'mutation') yield* Deferred.await(mutationStarted)
            return yield* read()
          }),
          Effect.gen(function* () {
            if (first === 'read') yield* Deferred.await(readStarted)
            yield* invalidate(transport)
            // Invalidation has finished; let the stale read complete.
            yield* Deferred.succeed(releaseRead, undefined)
          }),
        ], { concurrency: 'unbounded' })

        return [inFlight, yield* read(), yield* read()]
      })

      assert.deepEqual(
        await run(program, Layer.provide(withTransportCache(), inner)),
        { result: ['before', 'after', 'after'] },
      )
      assert.equal(reads, 2) // The fresh value is still cached.
    })
  }
}


for (const [method, raw] of [
  ['wallet_switchEthereumChain', false], ['debug_setHead', false],
  ['evm_mine', false], ['evm_mine', true],
]) {
  test('cache clears after ' + method + (raw ? ' via raw rpc' : ' via request'), async () => {
    let current = '1'
    const inner = testTransport(action => Effect.suspend(() => {
      if (action === 'net_version') return Effect.succeed(current)
      current = '2'
      // The node applied the update but the transport lost the reply.
      return action === 'evm_mine'
        ? Effect.fail(new TransportError({ transport: 'test', method, message: 'lost reply' }))
        : Effect.succeed(true)
    }))
    const program = Effect.gen(function* () {
      const transport = yield* Transport
      const read = () => transport.request('net_version')
      assert.equal(yield* read(), '1')
      const update = raw
        ? transport.rpc(JSON.stringify({ jsonrpc: '2.0', id: 1, method }))
        : transport.request(method)
      if (method === 'evm_mine') {
        assert.equal((yield* Effect.flip(update))._tag, 'TransportError')
      } else {
        yield* update
      }
      return yield* read()
    })
    assert.deepEqual(await run(program, Layer.provide(withTransportCache(), inner)), { result: '2' })
  })
}

test('cache evicts the oldest key at capacity', () =>
  scenario({ maxEntries: 2 }, { net_version: '1', eth_chainId: '0x1', web3_clientVersion: 'test' },
    function* ({ read, count }) {
      yield* read('net_version')
      yield* read('eth_chainId')
      yield* read('web3_clientVersion')
      yield* read('eth_chainId')
      yield* read('net_version')
      assert.equal(count('net_version'), 2)
      assert.equal(count('eth_chainId'), 1)
    }))

// A node can advertise the head before it serves all of its blocks.
// Advance the head after the gap so even a watcher that skips it will terminate.
for (const [label, options, heads, expected] of [
  ['bounded backfill', { fromBlock: 1n, toBlock: 3n }, [3, 4], [1, 2, 3]],
  ['final height', { fromBlock: 2n, toBlock: 2n }, [2, 2], [2]],
  ['emitCurrent', { emitCurrent: true, toBlock: 3n }, [2, 3], [2, 3]],
  ['live tail', { toBlock: 3n }, [1, 3, 4], [2, 3]],
  ['head regression', { fromBlock: 2n, toBlock: 3n }, [3, 1, 3], [2, 3]],
]) {
  test('blockStream retries a transient hole in ' + label, async () => {
    const trace = []
    let polls = 0
    let missing = true
    const layer = testTransport((method, params) => Effect.sync(() => {
      if (method === 'eth_blockNumber') {
        assert.ok(polls < heads.length, 'unexpected poll')
        return '0x' + heads[polls++]
      }
      assert.equal(method, 'eth_getBlockByNumber')
      trace.push([polls, params[0]])
      if (params[0] === '0x2' && missing) {
        missing = false
        return null
      }
      return { number: params[0] }
    }))
    const { result } = await run(Stream.runCollect(blockStream({ ...options, pollInterval: 1 })), layer)
    assert.deepEqual(result.map(b => Number(b.number)), expected)
    const retry = trace.filter(([, n]) => n === '0x2')
    assert.equal(retry.length, 2)
    assert.equal(retry[1][0], heads.length)
    assert.ok(retry[0][0] < retry[1][0], 'retry must wait for the next poll')
  })
}

test('transactionStream preserves full transactions across two missing responses', async () => {
  let reads = 0
  const layer = testTransport((method, params) => Effect.sync(() => {
    if (method === 'eth_blockNumber') return '0x2'
    assert.deepEqual(params, [params[0], true])
    if (params[0] === '0x1' && ++reads <= 2) return null
    return { number: params[0], transactions: [{ blockNumber: params[0] }] }
  }))
  const stream = transactionStream({ fromBlock: 1n, toBlock: 2n, pollInterval: 1 })
  assert.deepEqual(await run(Stream.runCollect(stream), layer), {
    result: [{ blockNumber: '0x1' }, { blockNumber: '0x2' }],
  })
})

test('Evm.watchBlocks stops at a gap without replaying the delivered prefix', async () => {
  const reads = []
  const heads = ['0x0', '0x3', '0x4']
  const layer = engine(q => {
    if (q.method === 'eth_blockNumber') {
      assert.ok(heads.length, 'unexpected poll')
      return ok(q, heads.shift())
    }
    assert.equal(q.method, 'eth_getBlockByNumber')
    const number = q.params[0]
    reads.push(number)
    return ok(q, reads.length === 2 ? null : { number })
  })
  const program = Effect.flatMap(Evm, evm => Stream.runCollect(Stream.take(evm.watchBlocks(1), 3)))
  const { result } = await run(program, layer)
  assert.deepEqual(result.map(b => b.number), ['0x1', '0x2', '0x3'])
  assert.deepEqual(reads.slice(0, 4), ['0x1', '0x2', '0x2', '0x3'])
})

const endpoints = [
  ['empty host', 'https://', false],
  ['empty authority', 'http:///rpc', false],
  ['invalid host', 'https://bad host', false],
  ['invalid port', 'https://rpc.example:65536/node', false],
  ['malformed IPv6', 'http://[::1', false],
  ['non-HTTP scheme', 'wss://rpc.invalid', false],
  ['uppercase scheme', 'HTTPS://rpc.example', true],
  ['IPv6 loopback', 'http://[::1]:8545', true],
  ['path and query', 'https://rpc.example/path%20with%20spaces?network=1', true],
  ['local RPC', 'http://localhost:8545', true],
]
for (const [name, layer] of [
  ['makeCommonLayer', fork => makeCommonLayer({ fork })],
  ['withFork', fork => Layer.provide(withFork(fork), AnvilCommon)],
]) {
  for (const [label, url, valid] of endpoints) {
    test(name + ' validates fork.url with ' + label, async () => {
      const fork = { url, blockNumber: 0n }
      const result = await Effect.runPromise(Effect.match(Effect.provide(Common, layer(fork)), {
        onFailure: error => [error._tag, error.field],
        onSuccess: common => common.fork,
      }))
      assert.deepEqual(result, valid ? fork : ['InvalidConfigError', 'fork.url'])
    })
  }
}
