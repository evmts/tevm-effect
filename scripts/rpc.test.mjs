import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SubscriptionManager, SubscriptionManagerLive, accountBalanceStream, testTransport, AnvilCommon, Evm, EvmLive, HttpTransport, Transport, ZevmBackend } from '@tevm/effect'
import { toVoltaireTransport } from '@tevm/effect/voltaire'
import { Effect, Layer, Stream } from 'effect'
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
