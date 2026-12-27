import { Effect, Exit, Layer, Stream, Tracer } from "effect"
import { HttpClient, HttpClientError, HttpServerResponse } from "effect/http"
import { describe, expect, it } from "vitest"
import { TransportError } from "../errors.vibe"
import { HttpTransport, testTransport, Transport, withTransportLogging } from "./transport.vibe"
import { type TransportSummary, withTransportHooks } from "./transport-decorators.vibe"

function http(send: Parameters<typeof HttpClient.make>[0], timeout?: number) {
  const client = Layer.succeed(HttpClient.HttpClient, HttpClient.make(send))
  const options = { headers: { authorization: "synthetic-auth" }, timeout }
  return Layer.provide(HttpTransport("https://rpc.invalid/synthetic-path?token=synthetic-key", options), client)
}

function reply(body: string, status = 200) {
  return http((request) => Effect.succeed(
    HttpServerResponse.toClientResponse(HttpServerResponse.text(body, { status }), { request }),
  ))
}

const fail = (layer: Layer.Layer<Transport>) => Effect.runPromise(Effect.provide(
  Effect.flatMap(Transport, (t) => Effect.flip(t.request("eth_call", ["synthetic-param"]))),
  layer,
))

describe("HTTP transport failures", () => {
  it("drops URL, client cause, request headers and parameters on connection failure", async () => {
    const error = await fail(http((request) => Effect.fail(new HttpClientError.HttpClientError({
      reason: new HttpClientError.TransportError({ request, cause: "synthetic-cause" }),
    }))))
    expect(error).toMatchObject({ transport: "http", method: "eth_call", message: "HTTP request failed" })
    expect(error.cause).toBeUndefined()
    expect(JSON.stringify(error)).not.toContain("synthetic-")
  })

  it("keeps only transport metadata for a non-success response and closes its scope", async () => {
    const signals: AbortSignal[] = []
    const error = await fail(http((request, _url, signal) => {
      signals.push(signal)
      const response = HttpServerResponse.text("synthetic-body", { status: 503 })
      return Effect.succeed(HttpServerResponse.toClientResponse(response, { request }))
    }))
    expect(error).toMatchObject({ statusCode: 503, method: "eth_call", message: "HTTP status error" })
    expect(JSON.stringify(error)).not.toContain("synthetic-")
    expect(signals[0]?.aborted).toBe(true)
  })

  it("does not echo URLs or decoder details on timeout or invalid JSON", async () => {
    const timeout = await fail(http(() => Effect.never, 1))
    expect(timeout.message).toBe("HTTP request timed out")
    const invalid = await fail(reply("synthetic-body"))
    expect(invalid).toMatchObject({ code: -32700, message: "Invalid JSON-RPC response" })
    expect(invalid.cause).toBeUndefined()
    expect(JSON.stringify([timeout, invalid])).not.toContain("synthetic-")
  })

  it("drops codec and body stream causes", async () => {
    const body = HttpServerResponse.stream(Stream.fail("synthetic-stream"))
    const broken = http(request => Effect.succeed(HttpServerResponse.toClientResponse(body, { request })))
    const unreadable = await fail(broken)
    expect(unreadable).toMatchObject({ statusCode: 200, message: "Failed to read HTTP response body" })
    expect(unreadable.cause).toBeUndefined()
    const circular: unknown[] = []
    circular.push({ "synthetic-key": circular })
    const encode = Effect.flatMap(Transport, t => Effect.flip(t.request("eth_call", circular)))
    const error = await Effect.runPromise(Effect.provide(encode, http(() => Effect.die("unexpected dispatch"))))
    expect(error.message).toBe("Failed to encode JSON-RPC request")
    expect(error.cause).toBeUndefined()
    expect(JSON.stringify([unreadable, error])).not.toContain("synthetic-")
  })

  it("preserves application-level revert details from a valid RPC envelope", async () => {
    const application = { code: -32000, message: "execution reverted", data: "0xdead" }
    const error = await fail(reply(JSON.stringify({ jsonrpc: "2.0", id: 1, error: application })))
    expect(error).toMatchObject(application)
  })
})

describe("transport diagnostics", () => {
  it("reports one summary per dispatch without exposing a raw batch, notification, result or error", async () => {
    const summaries: TransportSummary[] = []
    const failure = new TransportError({ transport: "test", message: "synthetic-error" })
    const batch = '[{"jsonrpc":"2.0","id":1,"method":"synthetic-method"}]'
    const base = Layer.succeed(Transport, {
      request: () => Effect.fail(failure),
      rpc: (body) => body === "synthetic-failure"
        ? Effect.fail(failure)
        : Effect.succeed(body === batch ? "secret" : null),
    })
    const hooks = withTransportHooks({ onComplete: summary => Effect.sync(() => { summaries.push(summary) }) })
    const program = Effect.gen(function*() {
      const transport = yield* Transport
      expect(yield* Effect.flip(transport.request("synthetic-method", ["synthetic-param"]))).toBe(failure)
      expect(yield* transport.rpc(batch)).toBe("secret")
      expect(yield* transport.rpc('{"method":"synthetic-notification"}')).toBeNull()
      expect(yield* Effect.flip(transport.rpc("synthetic-failure"))).toBe(failure)
    })
    await Effect.runPromise(Effect.provide(program, Layer.provide(hooks, base)))
    const durationMs = expect.any(Number)
    expect(summaries).toEqual([
      { operation: "request", outcome: "failure", durationMs },
      { operation: "rpc", outcome: "success", durationMs },
      { operation: "rpc", outcome: "success", durationMs },
      { operation: "rpc", outcome: "failure", durationMs },
    ])
    expect(summaries.every(s => s.durationMs >= 0)).toBe(true)
  })

  it("preserves success if the completion observer dies", async () => {
    const hooks = withTransportHooks({ onComplete: () => Effect.die("broken observer") })
    const layer = Layer.provide(hooks, testTransport(() => Effect.succeed(42)))
    const value = await Effect.runPromise(Effect.provide(Effect.flatMap(Transport, t => t.request("read")), layer))
    expect(value).toBe(42)
  })

  it("keeps URLs, method names, payloads and causes off spans including their final exit", async () => {
    const spans: Tracer.Span[] = []
    const tracer = Tracer.make({
      span(options) {
        const span = Tracer.nativeTracer.span(options)
        spans.push(span)
        return span
      },
    })
    const layer = Layer.provide(withTransportLogging, reply("synthetic-payload"))
    const program = Effect.gen(function*() {
      const t = yield* Transport
      expect(yield* t.rpc("synthetic-raw")).toBe("synthetic-payload")
      const error = yield* Effect.flip(t.request("synthetic-method", ["synthetic-param"]))
      expect(error.code).toBe(-32700)
    })
    await Effect.runPromise(Effect.withTracer(Effect.provide(program, layer), tracer))
    expect(spans.map(span => span.name)).toEqual(["tevm.rpc.raw", "tevm.rpc.request"])
    expect(spans.map(span => span.attributes.get("tevm.outcome"))).toEqual(["success", "failure"])
    for (const span of spans) {
      expect(span.status._tag).toBe("Ended")
      if (span.status._tag === "Ended") {
        const exit = span.status.exit
        expect(Exit.isSuccess(exit)).toBe(span.name === "tevm.rpc.raw")
        if (Exit.isSuccess(exit)) expect(exit.value).toBeUndefined()
        expect(JSON.stringify([exit, [...span.attributes]])).not.toContain("synthetic-")
      }
    }
  })
})
