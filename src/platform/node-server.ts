// Node.js HTTP server Layer helper mounting tevm-effect's platform-agnostic
// `makeJsonRpcHttpRouter` on `@effect/platform-node`'s `NodeHttpServer`.
// `@effect/platform-node` is loaded dynamically only when the server Layer is
// built so importing `@tevm/effect/platform/node` (for example for
// `ZevmBackendNode` alone) does not require the optional peer at module load.

import { createServer } from "node:http"
import * as Effect from "effect/Effect"
import type * as HttpServer from "effect/http/HttpServer"
import { ServeError } from "effect/http/HttpServerError"
import * as Layer from "effect/Layer"

/** @throws {never} */
export function makeNodeHttpServerLayer(
  options: { readonly port: number; readonly host?: string },
): Layer.Layer<HttpServer.HttpServer, ServeError> {
  return Layer.unwrap(
    Effect.tryPromise({
      try: async () => {
        const { NodeHttpServer } = await import("@effect/platform-node")
        const layer: Layer.Layer<HttpServer.HttpServer, ServeError> = NodeHttpServer.layer(createServer, {
          port: options.port,
          host: options.host ?? "127.0.0.1",
        })
        return layer
      },
      catch: (cause) =>
        new ServeError({
          cause: new Error(
            `Failed to load optional peer "@effect/platform-node" for serveJsonRpcNode. `
              + `Install @effect/platform-node to serve JSON-RPC over Node HTTP.`,
            { cause },
          ),
        }),
    }),
  )
}
