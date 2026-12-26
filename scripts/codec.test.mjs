import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AbiCodec, AbiCodecZevm, testTransport } from '@tevm/effect'
import { Effect, Layer } from 'effect'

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
