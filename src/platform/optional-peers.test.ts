import { execFileSync } from "node:child_process"
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { Effect, Layer } from "effect"
import { describe, expect, it } from "vitest"
import { AnvilCommon, TevmCoreLive } from "../index.vibe"
import { ZevmBackendMemory } from "../testing/index.vibe"
import { serveJsonRpcNode } from "./node.vibe"

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..")

function getFreePort(): Promise<number> {
  return new Promise((res, rej) => {
    const server = createServer()
    server.once("error", rej)
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address()
      const port = typeof addr === "object" && addr !== null ? addr.port : 0
      server.close((err) => (err ? rej(err) : res(port)))
    })
  })
}

function installIsolatedPackageWithoutOptionalPeers(projectDir: string) {
  const nm = join(projectDir, "node_modules")
  const pkgDir = join(nm, "@tevm", "effect")
  mkdirSync(pkgDir, { recursive: true })
  mkdirSync(join(nm, "@noble"), { recursive: true })
  // Copy package files (instead of symlinking repoRoot) so Node ESM resolution
  // stays strictly inside projectDir/node_modules and cannot see repoRoot/node_modules.
  cpSync(join(repoRoot, "package.json"), join(pkgDir, "package.json"))
  cpSync(join(repoRoot, "dist"), join(pkgDir, "dist"), { recursive: true })
  cpSync(join(repoRoot, "wasm"), join(pkgDir, "wasm"), { recursive: true })
  for (const dep of ["effect", "vibelang-runtime", "@noble/post-quantum"]) {
    symlinkSync(join(repoRoot, "node_modules", dep), join(nm, dep), "dir")
  }
}

describe("optional peer dependency isolation (#6)", () => {
  it("keeps optional peers out of static imports in replay and platform/node sources", () => {
    const files = [
      "src/platform/node.vibe",
      "src/platform/node-server.ts",
      "src/platform/node-backend.ts",
      "src/replay/index.vibe",
      "src/replay/fork-replay.vibe",
      "src/replay/keccak.ts",
    ]
    const eagerPeerImport = /^\s*import\b[^;]*from\s+["'](?:@effect\/platform-node|@tevm\/voltaire|@evmts\/zevm)(?:\/|["'])/m
    for (const rel of files) {
      const source = readFileSync(join(repoRoot, rel), "utf8")
      expect(eagerPeerImport.test(source), `${rel} must not statically import an optional peer`).toBe(false)
    }
  })

  it("lazily loads @effect/platform-node in serveJsonRpcNode and serves real JSON-RPC over HTTP", async () => {
    const port = await getFreePort()
    const tevm = Layer.provideMerge(TevmCoreLive, Layer.merge(AnvilCommon, ZevmBackendMemory))
    const serverLayer = Layer.provide(serveJsonRpcNode({ port, host: "127.0.0.1" }), tevm)

    const chainId = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function*() {
          yield* Layer.build(serverLayer)
          const res = yield* Effect.tryPromise(() =>
            fetch(`http://127.0.0.1:${port}/`, {
              method: "POST",
              headers: { "content-type": "application/json", connection: "close" },
              body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
            }).then((r) => r.json() as Promise<{ readonly result?: string }>)
          )
          return res.result
        }),
      ),
    )

    expect(chainId).toBe("0x7a69")
  }, 15_000)

  it("loads @tevm/effect/replay and @tevm/effect/platform/node in an isolated project with zero optional peers", () => {
    if (!existsSync(join(repoRoot, "dist/platform/node.js")) || !existsSync(join(repoRoot, "dist/replay/index.js"))) {
      return
    }
    const sandbox = mkdtempSync(join(tmpdir(), "tevm-effect-no-peers-"))
    try {
      writeFileSync(join(sandbox, "package.json"), JSON.stringify({ name: "no-peers", private: true, type: "module" }))
      installIsolatedPackageWithoutOptionalPeers(sandbox)
      const wasmPath = join(repoRoot, "wasm", "zevm-call.wasm")
      const probe = `
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { Effect, Layer } from "effect"
import * as core from "@tevm/effect"
import * as testing from "@tevm/effect/testing"
import * as wasm from "@tevm/effect/platform/wasm"
import * as nodePlatform from "@tevm/effect/platform/node"
import * as replay from "@tevm/effect/replay"

assert.equal(typeof core.TevmCoreLive, "object")
assert.equal(typeof testing.ZevmBackendMemory, "object")
assert.equal(typeof wasm.ZevmBackendWasm, "function")
assert.equal(typeof nodePlatform.ZevmBackendNode, "function")
assert.equal(typeof nodePlatform.serveJsonRpcNode, "function")

// Pure replay helpers work without @tevm/voltaire
const base = replay.chainConfigForId(8453n)
assert.equal(base.name, "Base")
assert.equal(replay.effectiveGasPrice(10n, undefined, 30n, 2n), 12n)
assert.equal(replay.intrinsicGas(new Uint8Array([0, 1]), false, true, 0, 0, 0), 21020n)

// Building serveJsonRpcNode without @effect/platform-node fails cleanly with ServeError
const tevm = Layer.provideMerge(core.TevmCoreLive, Layer.merge(core.AnvilCommon, testing.ZevmBackendMemory))
const serveErr = await Effect.runPromise(
  Effect.flip(Effect.scoped(Layer.build(Layer.provide(nodePlatform.serveJsonRpcNode({ port: 0 }), tevm)))),
)
assert.equal(serveErr._tag, "ServeError")
assert.match(String(serveErr.cause), /@effect\\/platform-node/)

// forkSimulate works end-to-end without @tevm/voltaire when ReplayKeccakLayer is provided
const CONTRACT = "0x4200000000000000000000000000000000000006"
const CALLER = "0x0000000000000000000000000000000000000001"
const mockRpc = replay.ReplayRpcLayer({
  request: (method, params) => {
    if (method === "eth_chainId") return Effect.succeed("0x2105")
    if (method === "eth_getBlockByNumber") {
      return Effect.succeed({
        number: "0x100",
        hash: "0x" + "11".repeat(32),
        timestamp: "0x6af4955b",
        gasLimit: "0x1c9c380",
        miner: "0x4200000000000000000000000000000000000011",
        mixHash: "0x" + "22".repeat(32),
        baseFeePerGas: "0x100",
        transactions: [],
      })
    }
    if (method === "eth_getBalance") return Effect.succeed("0xde0b6b3a7640000")
    if (method === "eth_getTransactionCount") return Effect.succeed("0x1")
    if (method === "eth_getCode") {
      return Effect.succeed(String(params?.[0] ?? "").toLowerCase() === CONTRACT ? "0x602a60005260206000f3" : "0x")
    }
    return Effect.fail(new Error("unexpected " + method))
  },
})
const wasmLayer = replay.wasmCallEngine(replay.WasmSource.Bytes({ bytes: new Uint8Array(readFileSync(${JSON.stringify(wasmPath)})) }))

const okRes = await Effect.runPromise(
  replay.forkSimulate({ blockNumber: 256n, from: CALLER, to: CONTRACT, data: "0x" }).pipe(
    Effect.provide(Layer.mergeAll(
      wasmLayer,
      mockRpc,
      replay.ReplayMeterNoop,
      replay.ReplayKeccakLayer({ hashHex: () => Effect.succeed("0x" + "cd".repeat(32)) }),
    )),
  ),
)
assert.equal(okRes.status, "success")
assert.equal(okRes.output[31], 0x2a)

// Without ReplayKeccakLayer and without @tevm/voltaire, contract bytecode fails with StateForkError
const keccakErr = await Effect.runPromise(
  Effect.flip(
    replay.forkSimulate({ blockNumber: 256n, from: CALLER, to: CONTRACT, data: "0x" }).pipe(
      Effect.provide(Layer.mergeAll(wasmLayer, mockRpc, replay.ReplayMeterNoop)),
    ),
  ),
)
assert.equal(keccakErr._tag, "StateForkError")
assert.match(keccakErr.message, /@tevm\\/voltaire/)
console.log("ZERO_PEERS_OK")
`
      writeFileSync(join(sandbox, "probe.mjs"), probe)
      const out = execFileSync(process.execPath, ["probe.mjs"], {
        cwd: sandbox,
        encoding: "utf8",
      })
      expect(out.trim()).toBe("ZERO_PEERS_OK")
    } finally {
      rmSync(sandbox, { recursive: true, force: true })
    }
  })
})
