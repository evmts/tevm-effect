import { describe, expect, it } from "vitest"
import { decodeErrorStringRevert } from "./index.vibe"

const SEED = 0x5eed1234
const EDGES = [0x00, 0x7f, 0x80, 0x7ff, 0x800, 0xd7ff, 0xe000, 0xfeff, 0xfffd, 0xffff, 0x10000, 0x10ffff]
const RANGES = [[0x00, 0x7f], [0x80, 0x7ff], [0x800, 0xd7ff], [0xe000, 0xffff], [0x10000, 0x10ffff]] as const

function random(seed: number): (bound: number) => number {
  let state = seed >>> 0
  return (bound) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return Math.floor((state / 0x100000000) * bound)
  }
}

// Written from the UTF-8 bit layout so the expected bytes do not come from a platform codec.
function utf8(point: number): number[] {
  const tail = (shift: number) => 0x80 | ((point >> shift) & 0x3f)
  if (point < 0x80) return [point]
  if (point < 0x800) return [0xc0 | (point >> 6), tail(0)]
  if (point < 0x10000) return [0xe0 | (point >> 12), tail(6), tail(0)]
  return [0xf0 | (point >> 18), tail(12), tail(6), tail(0)]
}

function word(value: number): Uint8Array {
  const out = new Uint8Array(32)
  for (let i = 31, rest = value; rest > 0; i--, rest = Math.floor(rest / 256)) out[i] = rest % 256
  return out
}

// Gaps and trailing bytes hold "A", so reading outside the declared string changes the result.
function frame(payload: readonly number[], offset = 32, length = payload.length, trailing = 0): Uint8Array {
  const out = new Uint8Array(36 + offset + payload.length + trailing).fill(0x41)
  out.set([0x08, 0xc3, 0x79, 0xa0])
  out.set(word(offset), 4)
  out.set(word(length), 4 + offset)
  out.set(payload, 36 + offset)
  return out
}

describe("Error(string) byte lengths", () => {
  it("anchors the generated encoder to known UTF-8 bytes", () => {
    expect([0x24, 0xe9, 0x20ac, 0x1f600].map(utf8)).toEqual([
      [0x24],
      [0xc3, 0xa9],
      [0xe2, 0x82, 0xac],
      [0xf0, 0x9f, 0x98, 0x80],
    ])
  })

  it("counts bytes and replaces a character split by the declared length", () => {
    const payload = EDGES.flatMap(utf8)
    let complete = ""
    let at = 0
    for (const point of EDGES) {
      const width = utf8(point).length
      for (let used = 0; used < width; used++) {
        const expected = complete + (used === 0 ? "" : "\ufffd")
        expect(decodeErrorStringRevert(frame(payload, 32, at + used)), `length ${at + used}`).toBe(expected)
      }
      complete += String.fromCodePoint(point)
      at += width
    }
    expect(decodeErrorStringRevert(frame(payload))).toBe(complete)
  })

  it("decodes seeded strings at arbitrary offsets inside a larger buffer", () => {
    const next = random(SEED)
    for (let run = 0; run < 100; run++) {
      const points = Array.from({ length: 1 + next(24) }, () => {
        const [low, high] = RANGES[next(RANGES.length)]!
        return low + next(high - low + 1)
      })
      const offset = 32 + next(300)
      const encoded = frame(points.flatMap(utf8), offset, undefined, next(40))
      const backing = new Uint8Array(encoded.length + 14).fill(0x42)
      backing.set(encoded, 7)
      const before = backing.slice()
      const label = `seed ${SEED}, run ${run}, offset ${offset}, points ${points.join(",")}`
      const actual = decodeErrorStringRevert(backing.subarray(7, 7 + encoded.length))
      expect(actual, label).toBe(String.fromCodePoint(...points))
      expect(backing, label).toEqual(before)
    }
  })

  it("rejects every truncation even when the missing bytes exist in the backing buffer", () => {
    const payload = [0xe9, 0x20ac, 0x1f600].flatMap(utf8)
    for (const offset of [32, 45, 96]) {
      const full = frame(payload, offset)
      for (let size = 0; size < full.length; size++) {
        expect(decodeErrorStringRevert(full.subarray(0, size)), `offset ${offset}, size ${size}`).toBeUndefined()
      }
      expect(decodeErrorStringRevert(full)).toBe("\u00e9\u20ac\u{1f600}")
    }
  })

  it("accepts the last valid offset and length but not one byte more", () => {
    for (const offset of [32, 255, 256]) {
      const empty = frame([], offset)
      expect(decodeErrorStringRevert(empty)).toBe("")
      empty.set(word(offset + 1), 4)
      expect(decodeErrorStringRevert(empty)).toBeUndefined()
    }
    for (const count of [85, 86, 21846]) {
      const payload = Array.from({ length: count }, () => utf8(0x20ac)).flat()
      expect(decodeErrorStringRevert(frame(payload)) === "\u20ac".repeat(count), `count ${count}`).toBe(true)
      expect(decodeErrorStringRevert(frame(payload, 32, payload.length + 1))).toBeUndefined()
    }
  })

  it("checks the high bytes of both 256-bit words", () => {
    const valid = frame(utf8(0x20ac), 64)
    expect(decodeErrorStringRevert(valid)).toBe("\u20ac")
    for (const start of [4, 68]) {
      for (let i = 0; i < 30; i++) {
        const oversized = valid.slice()
        oversized[start + i] = 1
        expect(decodeErrorStringRevert(oversized), `word ${start}, byte ${i}`).toBeUndefined()
      }
    }
  })
})
