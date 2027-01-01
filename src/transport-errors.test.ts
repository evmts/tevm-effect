import { describe, expect, it } from "vitest"
import {
  classifyRpcError,
  ExecutionRevertedError,
  NodeClosedError,
  toTransportError,
  TransportError,
  ZevmBindingError,
} from "./errors.vibe"

describe("RPC error precedence", () => {
  it("retains an invalid-parameter error even when the diagnostic mentions a revert", () => {
    const payload = { code: -32602, message: "invalid revert argument", data: { field: "id" } }
    const classified = classifyRpcError("evm_revert", payload)
    expect(classified).toMatchObject({ _tag: "JsonRpcInvalidParamsError", data: payload.data })
  })

  it.each([-32099, -32000, 0])("retains server code %i on a message-classified revert", (code) => {
    const payload = { code, message: "Execution REVERTED", data: "0xdead" }
    const failure = classifyRpcError("eth_call", payload)
    expect(failure).toMatchObject({ _tag: "ExecutionRevertedError", ...payload })
    const wrapped = toTransportError("memory", "batch", failure)
    expect(wrapped).toMatchObject({ method: "eth_call", ...payload })
    expect(wrapped.cause).toBe(failure)
  })

  it.each(["zevm_revert", "anvil_revert", "evm_revert"])("keeps snapshot diagnostics for %s", (method) => {
    const message = "Cannot revert to an unknown snapshot"
    const data = { snapshotId: "0x2" }
    const failure = classifyRpcError(method, { code: -32000, message, data })
    expect(failure).toMatchObject({ _tag: "JsonRpcInternalError", method, code: -32000, message, data })
    const wrapped = toTransportError("memory", "batch", failure)
    expect(wrapped).toMatchObject({ method, code: -32000, message })
    expect(wrapped.data).toBe(data)
    expect(wrapped.cause).toBe(failure)
  })

  it("honors explicit execution revert code 3 even for a snapshot method", () => {
    const failure = classifyRpcError("zevm_revert", { code: 3, message: "failed", data: "0xdead" })
    expect(failure).toMatchObject({ _tag: "ExecutionRevertedError", code: 3, data: "0xdead" })
  })

  it("defaults to code 3 for a manually constructed revert without a wire code", () => {
    const failure = new ExecutionRevertedError({ method: "eth_call", message: "failed" })
    expect(toTransportError("memory", undefined, failure).code).toBe(3)
  })

  it("uses explicit revert status even without a matching text marker", () => {
    const failure = classifyRpcError("eth_call", { code: 3, message: "custom reason" })
    expect(failure).toMatchObject({ _tag: "ExecutionRevertedError", message: "custom reason" })
  })

  it("does not coerce structured revert data into hex bytes", () => {
    const error = classifyRpcError("eth_call", { code: 3, message: "failed", data: { reason: "denied" } })
    expect(toTransportError("memory", undefined, error).data).toBeUndefined()
  })

  it("does not infer a gas-cap error from text alone for unrelated codes", () => {
    const error = classifyRpcError("eth_call", { code: -32603, message: "failed to read gas limit" })
    expect(error._tag).toBe("JsonRpcInternalError")
  })

  it("preserves a vendor code and diagnostic object even for unrecognized failures", () => {
    const details = { host: "fixture", attempts: [1, 2] }
    const error = classifyRpcError("custom", { code: -31900, message: "unavailable", data: details })
    const result = toTransportError("in-memory", undefined, error)
    expect(result).toMatchObject({ code: -31900, method: "custom", message: "unavailable" })
    expect(result.data).toBe(details)
  })
})

describe("transport error wrapping", () => {
  it("does not double-wrap a previously classified transport error", () => {
    const error = new TransportError({ transport: "upstream", statusCode: 503, message: "busy" })
    expect(toTransportError("outer", "batch", error)).toBe(error)
  })

  it("prefers the failing RPC method to the outer batch operation", () => {
    const error = classifyRpcError("eth_getBalance", { code: -32601, message: "unavailable" })
    expect(toTransportError("native", "batch", error).method).toBe("eth_getBalance")
  })

  it("uses the caller method for a parse failure lacking its own method", () => {
    const error = classifyRpcError("unknown", { code: -32700, message: "unexpected token" })
    expect(toTransportError("memory", "eth_call", error)).toMatchObject({
      transport: "memory", method: "eth_call", code: -32700,
    })
  })

  it("retains invalid-request data when the originating method could not be determined", () => {
    const data = { unexpected: "missing id" }
    const error = classifyRpcError("unknown", { code: -32600, message: "invalid", data })
    const wrapped = toTransportError("test", undefined, error)
    expect(wrapped.data).toBe(data)
    expect(wrapped.method).toBeUndefined()
  })

  it("includes the operation of the closed node in the transport diagnostic", () => {
    const error = new NodeClosedError({ operation: "dispatch" })
    const result = toTransportError("memory", "eth_chainId", error)
    expect(result.message).toBe("Node is closed during dispatch")
    expect(result.cause).toBe(error)
    expect(result.code).toBeUndefined()
  })

  it("exposes a native binding reason without losing the underlying cause chain", () => {
    const cause = new TypeError("unsupported platform")
    const error = new ZevmBindingError({ reason: "could not load native module", cause })
    const result = toTransportError("native", undefined, error)
    expect(result.message).toBe("could not load native module")
    expect(result.cause).toBe(error)
    expect(error.cause).toBe(cause)
  })

  it("uses an ordinary exception's message without the class prefix", () => {
    const error = new RangeError("invalid height")
    const result = toTransportError("memory", "getBlock", error)
    expect(result.message).toBe("invalid height")
    expect(result.cause).toBe(error)
  })

  it("retains falsy rejection values when building a human-readable fallback", () => {
    const result = toTransportError("local", undefined, 0)
    expect(result.message).toBe("0")
    expect(result.cause).toBe(0)
  })
})
