import { decodeErrorStringRevert } from '@tevm/effect/replay'
import { VoltaireAbiCodecLive } from "@tevm/effect/voltaire"
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AbiCodec, AbiCodecZevm, CodecError, TransportError, getContractEvents, contractEventStream, testTransport, readContract, writeContract, hexToUtf8, utf8ToHex } from '@tevm/effect'
import { Effect, Layer, Stream } from 'effect'

const word = n => n.toString(16).padStart(64, '0')
const topic = '0x' + 'ab'.repeat(32)
const layer = Layer.provide(AbiCodecZevm, testTransport(() => Effect.succeed(topic)))
function run(use) {
  return Effect.runPromise(Effect.provide(Effect.match(Effect.flatMap(AbiCodec, use), {
    onFailure: error => ({ error }),
    onSuccess: value => ({ value }),
  }), layer))
}
const fn = type => [{ type: 'function', name: 'echo', inputs: [{ type }], outputs: [{ type }] }]
const encode = (type, x) => run(codec => codec.encodeFunctionData(fn(type), 'echo', [x]))
const decode = (type, data) => run(codec => codec.decodeFunctionResult(fn(type), 'echo', '0x' + data))
const event = (inputs, data, topics = []) => run(codec => codec.decodeEventLog(
  [{ type: 'event', name: 'Flag', inputs }],
  { topics: [topic, ...topics], data: '0x' + data },
))

for (const [name, exercise] of [
  ['uint array offset is not a scalar result', () => decode('uint256[]', word(32) + word(0))],
  ['fixed array arguments are unsupported', () => encode('uint8[2]', 1n)],
  ['uint width must be a multiple of eight', () => encode('uint7', 1)],
  ['uint width cannot exceed 256', () => decode('uint264', word(1))],
  ['no leading zero in type width', () => encode('uint08', 1)],
  ['uint8 input cannot spill into the upper bytes', () => encode('uint8', 256n)],
  ['uint16 result must be zero extended', () => decode('uint16', word(65536))],
  ['string false must not encode true', () => encode('bool', 'false')],
  ['bool requires a canonical zero or one', () => decode('bool', word(2))],
  ['address requires zero extension', () => decode('address', '1'.repeat(64))],
  ['malformed bytes32 is not hex', () => decode('bytes32', 'z'.repeat(64))],
  ['truncated non-indexed event bool', () => event([{ type: 'bool' }], '')],
  ['missing second data word', () => event([{ type: 'uint8' }, { type: 'bytes32' }], word(1))],
  ['missing indexed topic', () => event([{ type: 'address', indexed: true }], '')],
  ['short indexed topic', () => event([{ type: 'bool', indexed: true }], '', ['0x01'])],
  ['extra event topics', () => event([], '', [topic])],
  ['extra event words', () => event([], word(0))],
  ['constructor argument out of range', () => run(codec => codec.encodeDeployData(
    [{ type: 'constructor', inputs: [{ type: 'uint8' }] }], '0xaa', ['0x100']))],
]) {
  test(name, async () => {
    const result = await exercise()
    assert.equal(result.error?._tag, 'CodecError', JSON.stringify(result, (_, v) => typeof v === 'bigint' ? String(v) : v))
  })
}

test('mixed indexed and ordinary values preserve their positions', async () => {
  const { value } = await event([
    { name: 'n', type: 'uint8' },
    { name: 'flag', type: 'bool', indexed: true },
    { name: 'data', type: 'bytes32' },
  ], word(255) + word(17), ['0x' + word(0)])
  assert.deepEqual(value.args, { n: 255n, flag: false, data: '0x' + word(17) })
})

test('all uint sizes accept their exact maximum and reject overflow on both paths', async () => {
  for (let bits = 8; bits <= 256; bits += 8) {
    const limit = 1n << BigInt(bits)
    const type = 'uint' + bits
    const max = word(limit - 1n)
    assert.equal((await encode(type, '0x' + max)).value, topic.slice(0, 10) + max)
    assert.equal((await decode(type, max)).value, limit - 1n)
    assert.equal((await encode(type, limit)).error?._tag, 'CodecError')
    if (bits < 256) assert.equal((await decode(type, word(limit))).error?._tag, 'CodecError')
  }
})

test('unnamed event parameters retain independent positional slots', async () => {
  const { value } = await event([{ type: 'uint8', name: '' }, { type: 'uint8', name: '' }], word(7) + word(9))
  assert.deepEqual(value.args, { 0: 7n, 1: 9n })
})

const overload = (inputs, output) => ({
  type: 'function', name: 'pick', stateMutability: 'view',
  inputs: inputs.map(type => ({ name: '', type })), outputs: [{ name: '', type: output }],
})
const empty = overload([], 'bool')
const numeric = overload(['uint256'], 'uint256')
const logical = overload(['bool'], 'bool')
const address = '0x' + '12'.repeat(20)

for (const [name, implementation] of [['static', AbiCodecZevm], ['Voltaire', VoltaireAbiCodecLive]]) {
  function invoke(abi, functionName, args, simulate = false) {
    const calls = []
    const transport = testTransport((method, params) => Effect.sync(() => {
      if (method === 'web3_sha3') return topic
      assert.equal(method, 'eth_call')
      calls.push(params[0].data)
      return '0x' + word(1)
    }))
    const params = { abi, address, functionName, args }
    const action = simulate ? writeContract({ ...params, addToBlockchain: false }) : readContract(params)
    return Effect.runPromise(Effect.provide(Effect.match(action, {
      onFailure: error => ({ error, calls }),
      onSuccess: result => ({ value: simulate ? result.decoded : result, calls }),
    }), Layer.provideMerge(implementation, transport)))
  }

  for (const [order, abi] of [['first', [empty, numeric]], ['last', [numeric, empty]]]) {
    test(name + ' zero-argument overload ' + order, async () => {
      const result = await invoke(abi, 'pick')
      assert.equal(result.value, true)
      assert.equal(result.calls[0].length, 10)
    })
    test(name + ' one-argument overload with zero-argument declaration ' + order, async () => {
      const result = await invoke(abi, 'pick', [42n])
      assert.equal(result.value, 1n)
      assert.equal(result.calls[0].slice(10), word(42))
    })
  }

  test(name + ' simulated write decodes with the input overload', async () => {
    assert.equal((await invoke([empty, numeric], 'pick', [0n], true)).value, 1n)
  })
  test(name + ' explicit signature disambiguates equal input counts', async () => {
    const abi = [numeric, logical]
    const result = await invoke(abi, 'pick(bool)', [true])
    assert.equal(result.value, true)
    assert.deepEqual(result.calls, (await invoke([logical], 'pick', [true])).calls)
  })
  test(name + ' ambiguous names fail before submitting a call', async () => {
    const { error, calls } = await invoke([numeric, logical], 'pick', [1n])
    assert.equal(error?._tag, 'CodecError')
    assert.deepEqual(calls, [])
  })
  test(name + ' wrong signature arity fails before submitting a call', async () => {
    const { error, calls } = await invoke([empty, numeric], 'pick(uint256)', [])
    assert.equal(error?._tag, 'CodecError')
    assert.deepEqual(calls, [])
  })
}

test('direct result decoding requires a unique overload', async () => {
  const decode = (name, count) => run(codec => codec.decodeFunctionResult([empty, numeric], name, '0x' + word(1), count))
  assert.equal((await decode('pick')).error?._tag, 'CodecError')
  assert.equal((await decode('pick', 1)).value, 1n)
  assert.equal((await decode('pick()')).value, true)
})

test('explicit nested tuple array signatures preserve dimensions', async () => {
  const fn = { ...empty, inputs: [{ type: 'tuple[][2]', components: [
    { type: 'uint256' }, { type: 'tuple', components: [{ type: 'bool' }] },
  ] }] }
  const decode = name => run(codec => codec.decodeFunctionResult([fn, numeric], name, '0x' + word(1)))
  assert.equal((await decode('pick((uint256,(bool))[][2])')).value, true)
  assert.equal((await decode('pick((uint256,(bool))[])')).error?._tag, 'CodecError')
})

for (const value of ['', '\uFEFF', '\uFEFF\uFEFF', '\uFEFFa\0🦊', 'a\uFEFFb']) {
  const hex = Buffer.from(value).toString('hex')
  test('hex preserves UTF-8 payload 0x' + hex, async () => {
    assert.equal(utf8ToHex(value), '0x' + hex)
    assert.equal(await Effect.runPromise(hexToUtf8('0x' + hex)), value)
  })
  test('Error(string) preserves UTF-8 payload 0x' + hex, () => {
    assert.equal(decodeErrorStringRevert(revertData(hex)), value)
  })
}

function revertData(hex) {
  const body = hex.padEnd(Math.ceil(hex.length / 64) * 64, '0')
  return Buffer.from('08c379a0' + word(32) + word(hex.length / 2) + body, 'hex')
}

test('invalid UTF-8 after a leading mark stays strict for hex and lossy for replay', async () => {
  const bad = 'efbbbfff'
  const error = await Effect.runPromise(Effect.flip(hexToUtf8('0x' + bad)))
  assert.equal(error._tag, 'CodecError')
  assert.equal(decodeErrorStringRevert(revertData(bad)), '\uFEFF\uFFFD')
})

const flagAbi = [{ type: 'event', name: 'Flag', inputs: [{ name: 'active', type: 'bool', indexed: false }] }]
const tagged = { address, topics: [topic], data: '0x' + word(1) }
const unrelated = { ...tagged, topics: ['0x' + 'ff'.repeat(32)] }
for (const [kind, query] of [
  ['query', () => getContractEvents(flagAbi, { address })],
  ['stream', () => Stream.runCollect(contractEventStream(flagAbi, { address }, { fromBlock: 1n, toBlock: 1n }))],
]) {
  const read = (logs, codec = AbiCodecZevm, hash = Effect.succeed(topic)) => {
    const transport = testTransport(method => {
      if (method === 'eth_blockNumber') return Effect.succeed('0x1')
      if (method === 'eth_getLogs') return Effect.succeed(logs)
      if (method === 'web3_sha3') return hash
      return Effect.die(new Error(method))
    })
    return Effect.runPromise(Effect.provide(Effect.match(query(), {
      onSuccess: events => ({ events: Array.from(events) }),
      onFailure: error => ({ error }),
    }), Layer.provideMerge(codec, transport)))
  }

  test(kind + ' skips only unrelated event topics and preserves order', async () => {
    const off = { ...tagged, data: '0x' + word(0) }
    const result = await read([unrelated, tagged, unrelated, off])
    assert.deepEqual(result.events.map(event => event.args.active), [true, false])
  })
  test(kind + ' reports a failed event hash lookup', async () => {
    const cause = new TransportError({ transport: 'test', message: 'hash offline', method: 'web3_sha3' })
    const { error } = await read([tagged], AbiCodecZevm, Effect.fail(cause))
    assert.equal(error?._tag, 'CodecError')
    assert.equal(error.operation, 'keccak256')
    assert.equal(error.cause, cause)
  })
  test(kind + ' rejects a truncated matching event instead of returning a partial result', async () => {
    const { error } = await read([tagged, { ...tagged, data: '0x' }])
    assert.equal(error?._tag, 'CodecError')
    assert.equal(error.operation, 'decodeEventLog')
  })
  test(kind + ' skips unrelated Voltaire topics', async () => {
    assert.deepEqual(await read([unrelated], VoltaireAbiCodecLive), { events: [] })
  })
  for (const unmatchedEvent of [true, false]) {
    test(kind + ' respects explicit custom codec nonmatch ' + unmatchedEvent, async () => {
      const failure = new CodecError({ operation: 'custom', message: 'same message', unmatchedEvent })
      const codec = Layer.succeed(AbiCodec, { decodeEventLog: () => Effect.fail(failure) })
      const result = await read([tagged], codec)
      if (unmatchedEvent) assert.deepEqual(result.events, [])
      else assert.equal(result.error, failure)
    })
  }
}
