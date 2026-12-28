import { describe, expect, it } from "vitest"
import { isResponse, orderedResponses } from "./response.vibe"

const success = (id: number, result: unknown = "ok") => ({ jsonrpc: "2.0", id, result })
const failure = (id: number) => ({
  jsonrpc: "2.0",
  id,
  error: { code: -32602, message: "bad params", data: { field: "height" } },
})

describe("typed JSON-RPC envelope recognition", () => {
  it("accepts a null result for a missing resource", () => {
    expect(isResponse(success(0, null))).toBe(true)
  })

  it("rejects envelopes without the protocol version even when the result is valid", () => {
    expect(isResponse({ id: 1, result: 1 })).toBe(false)
  })

  it("rejects a notification with no correlating request ID", () => {
    expect(isResponse({ jsonrpc: "2.0", result: "orphan" })).toBe(false)
  })

  it("does not coerce a string ID into a numeric request ID", () => {
    expect(isResponse({ ...success(4), id: "4" })).toBe(false)
  })

  it("rejects an ID whose numeric representation could alias another request", () => {
    expect(isResponse(success(Number.MAX_SAFE_INTEGER + 1))).toBe(false)
  })

  it("requires one of result or error", () => {
    expect(isResponse({ jsonrpc: "2.0", id: 0 })).toBe(false)
  })

  it("rejects success and failure branches sent together even for a null result", () => {
    expect(isResponse({ ...failure(0), result: null })).toBe(false)
  })

  it("requires integral error codes", () => {
    expect(isResponse({ ...failure(0), error: { code: 1.5, message: "bad" } })).toBe(false)
  })

  it("rejects an error object with no textual diagnostic", () => {
    expect(isResponse({ ...failure(0), error: { code: -32601, message: { detail: "missing" } } })).toBe(false)
  })
})

describe("batch correlation", () => {
  it("orders mixed success and failure payloads by request ID without changing wire order", () => {
    const low = success(50, false)
    const high = failure(51)
    const batch = Object.freeze([high, low])
    const ordered = orderedResponses(batch, 50, 2)
    expect(ordered).toEqual([low, high])
    expect(ordered?.[1]).toBe(high)
    expect(batch).toEqual([high, low])
  })

  it("rejects a non-array envelope even for a one-item batch", () => {
    expect(orderedResponses(success(8), 8, 1)).toBeUndefined()
  })

  it("requires a complete batch even when all returned IDs are in range", () => {
    expect(orderedResponses([success(7), success(8)], 7, 3)).toBeUndefined()
  })

  it("rejects duplicate IDs even when one result is an error and the batch has the expected length", () => {
    expect(orderedResponses([failure(3), success(4), success(3)], 3, 3)).toBeUndefined()
  })

  it("prevents valid but stale IDs from an earlier batch entering the result", () => {
    expect(orderedResponses([success(10), success(9)], 10, 2)).toBeUndefined()
  })

  it("does not extend the result array for an ID just beyond the requested range", () => {
    expect(orderedResponses([success(10), success(12)], 10, 2)).toBeUndefined()
  })

  it("discards the whole batch if the final response is malformed", () => {
    expect(orderedResponses([success(1), { ...failure(2), error: null }], 1, 2)).toBeUndefined()
  })
})
