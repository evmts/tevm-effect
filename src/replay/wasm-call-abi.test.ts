import { describe, expect, it } from "vitest"
import { decodeCallResponse, KIND_DONE, KIND_MISSING, RESPONSE_MAGIC } from "./wasm-call-abi.ts"

const MAX_U256 = (1n << 256n) - 1n
const EMPTY_COUNT = [0, 0, 0, 0]

/** One non-zero byte per position catches any limb or byte swap; the rest are boundary values. */
const WORDS: ReadonlyArray<bigint> = [
  0n,
  1n,
  MAX_U256,
  0x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20n,
  ...[64n, 128n, 192n].flatMap((bits) => [(1n << bits) - 1n, 1n << bits]),
  ...Array.from({ length: 32 }, (_, i) => 0x80n << BigInt(8 * i)),
]

function le(value: number, size: number): Array<number> {
  return Array.from({ length: size }, (_, i) => Math.floor(value / 2 ** (8 * i)) % 256)
}

function wordBytes(word: bigint): Array<number> {
  const hex = word.toString(16).padStart(64, "0")
  return Array.from({ length: 32 }, (_, i) => Number.parseInt(hex.slice(2 * i, 2 * i + 2), 16))
}

/** Frames `body` as a response, placed `shift` bytes into a larger buffer. */
function response(kind: number, body: ReadonlyArray<number>, shift = 0): Uint8Array {
  const header = [...le(RESPONSE_MAGIC, 4), ...le(1, 2), kind, 0, ...le(16 + body.length, 4), ...EMPTY_COUNT]
  const backing = new Uint8Array(shift + header.length + body.length + 3).fill(0xee)
  backing.set([...header, ...body], shift)
  return backing.subarray(shift, shift + header.length + body.length)
}

function missingBody(words: ReadonlyArray<bigint>): Array<number> {
  const slots = words.flatMap((word) => [...new Array<number>(20).fill(0x11), ...wordBytes(word)])
  return [...EMPTY_COUNT, ...le(words.length, 4), ...slots, ...EMPTY_COUNT, ...EMPTY_COUNT]
}

/** Successful outcome with no output, logs or state, and a one-step trace holding `stack`. */
const TRACE_PREFIX = [
  ...[0, 0, 0, 0], // status, halt reason, reserved
  ...new Array<number>(16 + 20 + 4).fill(0), // gas used, refund, created address, output length
  ...new Array<number>(6 * 4).fill(0), // logs, accounts, storage, codes, accessed addresses, accessed slots
  ...[1, 0, 0, 0], // trace present, not truncated, reserved
  ...le(1, 4),
  ...new Array<number>(36).fill(0), // pc, op, error, depth, gas, gas cost, refund, memory size
]

function traceBody(stack: ReadonlyArray<bigint>): Array<number> {
  return [...TRACE_PREFIX, ...le(stack.length, 2), ...stack.flatMap(wordBytes), ...EMPTY_COUNT]
}

describe("decodeCallResponse 256-bit words", () => {
  it("decodes big-endian words at every alignment and view offset", () => {
    for (let shift = 0; shift < 8; shift++) {
      const decoded = decodeCallResponse(response(KIND_MISSING, missingBody(WORDS), shift))
      if (!decoded.ok || decoded.outcome._tag !== "Missing") throw new Error("expected a Missing outcome")
      expect(decoded.outcome.storageSlots.map((key) => key.slot)).toEqual(WORDS)
    }
  })

  it("decodes trace stacks in order", () => {
    const decoded = decodeCallResponse(response(KIND_DONE, traceBody(WORDS)))
    if (!decoded.ok || decoded.outcome._tag !== "Done") throw new Error("expected a Done outcome")
    expect(decoded.outcome.trace?.steps.map((step) => step.stack)).toEqual([WORDS])
  })

  it("reports the stack offset when a word is truncated", () => {
    const stackAt = TRACE_PREFIX.length + 2
    // Below 4 kept bytes the step is shorter than its fixed fields, so the step count is rejected first.
    for (let kept = 4; kept < 32; kept++) {
      const decoded = decodeCallResponse(response(KIND_DONE, traceBody([MAX_U256]).slice(0, stackAt + kept)))
      expect(decoded).toEqual({ ok: false, kind: "malformed", offset: 16 + stackAt, reason: "truncated done" })
    }
  })
})
