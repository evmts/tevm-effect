// Platform-agnostic WebAssembly backend for @evmts/zevm browser/WASI reactor.
// Zero node:* imports: runs natively in Cloudflare Workers (workerd), Browsers, and Node.js.

export interface WasmZevmBackendOptions {
  /** Precompiled WebAssembly.Module (required in Cloudflare Workers). */
  readonly module?: WebAssembly.Module
  /** Raw WASM bytes (compiled via WebAssembly.compile). */
  readonly bytes?: Uint8Array | ArrayBuffer
  /** URL to fetch & compile via WebAssembly.compileStreaming / fetch. */
  readonly url?: string | URL
}

export interface RawWasmZevmNode {
  rpc(request: string): string | null
  close(): void
}

interface ZevmWasmExports extends WebAssembly.Exports {
  readonly memory: WebAssembly.Memory
  readonly _initialize: () => void
  readonly zevm_alloc: (length: number) => number
  readonly zevm_free: (ptr: number, length: number) => void
  readonly zevm_node_create: (configPtr: number) => number
  readonly zevm_node_destroy: (handle: number) => void
  readonly zevm_node_rpc: (
    handle: number,
    reqPtr: number,
    reqLen: number,
    outPtr: number,
    outLenPtr: number,
  ) => number
  readonly zevm_node_free_response: (ptr: number, length: number) => void
}

const encoder = new TextEncoder()
const decoder = new TextDecoder()

export async function resolveWasmModule(options: WasmZevmBackendOptions): Promise<WebAssembly.Module> {
  if (options.module instanceof WebAssembly.Module) {
    return options.module
  }
  if (options.bytes !== undefined) {
    const copy = options.bytes instanceof Uint8Array
      ? new Uint8Array(options.bytes)
      : new Uint8Array(options.bytes.slice(0))
    return WebAssembly.compile(copy)
  }
  if (options.url !== undefined) {
    const response = await fetch(options.url)
    if (!response.ok) {
      throw new Error(`Failed to fetch ZEVM wasm from ${String(options.url)} (HTTP ${response.status})`)
    }
    const buf = await response.arrayBuffer()
    return WebAssembly.compile(buf)
  }
  throw new Error("ZevmBackendWasm requires one of { module, bytes, url }")
}

const REQUIRED_ZEVM_WASM_EXPORTS = [
  "_initialize",
  "zevm_alloc",
  "zevm_free",
  "zevm_node_create",
  "zevm_node_destroy",
  "zevm_node_rpc",
  "zevm_node_free_response",
] as const

function isZevmWasmExports(
  exports: WebAssembly.Exports,
): exports is WebAssembly.Exports & ZevmWasmExports {
  if (!(exports["memory"] instanceof WebAssembly.Memory)) return false
  for (const name of REQUIRED_ZEVM_WASM_EXPORTS) {
    if (typeof exports[name] !== "function") return false
  }
  return true
}

function createWasiImports(memoryView: () => DataView) {
  return {
    clock_time_get(id: number, _precision: bigint, out: number): number {
      if (id !== 0 && id !== 1) return 28
      const ns = id === 0
        ? BigInt(Date.now()) * 1_000_000n
        : BigInt(Math.floor((typeof performance !== "undefined" ? performance.now() : Date.now()) * 1e6))
      memoryView().setBigUint64(out, ns, true)
      return 0
    },
    fd_close: () => 8,
    fd_fdstat_get: () => 8,
    fd_filestat_get: () => 8,
    fd_pwrite: () => 8,
    fd_prestat_get: () => 8,
    fd_prestat_dir_name: () => 8,
    fd_read: () => 8,
    fd_seek: () => 8,
    path_open: () => 8,
    fd_write(fd: number, vec: number, count: number, out: number): number {
      if (fd !== 1 && fd !== 2) return 8
      const view = memoryView()
      let total = 0
      for (let i = 0; i < count; i++) {
        total += view.getUint32(vec + i * 8 + 4, true)
      }
      view.setUint32(out, total, true)
      return 0
    },
    proc_exit(status: number): never {
      throw new Error(`ZEVM WASM exited with status ${status}`)
    },
  }
}

export async function instantiateWasmZevmNode(
  module: WebAssembly.Module,
  chainId: number,
  hardfork?: string,
): Promise<RawWasmZevmNode> {
  if (!Number.isSafeInteger(chainId) || chainId < 1) {
    throw new RangeError(`chainId must be a positive safe integer, got ${chainId}`)
  }

  let api: ZevmWasmExports | undefined
  const memoryView = () => new DataView(api!.memory.buffer)

  const instance = await WebAssembly.instantiate(module, {
    wasi_snapshot_preview1: createWasiImports(memoryView),
    env: {
      js_opcode_callback: () => 0,
      js_precompile_callback: () => 0,
    },
  })
  if (!isZevmWasmExports(instance.exports)) {
    throw new Error("ZEVM WASM module is missing required reactor exports")
  }
  api = instance.exports
  api._initialize()

  function alloc(length: number): number {
    const ptr = api!.zevm_alloc(length)
    if (!ptr) throw new Error("ZEVM WASM allocation failed")
    return ptr >>> 0
  }

  const configBytes = encoder.encode(JSON.stringify({ chain_id: chainId, hardfork }) + "\0")
  const configPtr = alloc(configBytes.length)
  let handle = 0
  try {
    new Uint8Array(api.memory.buffer, configPtr, configBytes.length).set(configBytes)
    handle = api.zevm_node_create(configPtr)
  } finally {
    api.zevm_free(configPtr, configBytes.length)
  }
  if (!handle) {
    throw new Error("ZEVM WASM node initialization failed")
  }

  return createWasmNodeHandle(api, handle, alloc, memoryView)
}

function createWasmNodeHandle(
  initialApi: ZevmWasmExports,
  initialHandle: number,
  alloc: (length: number) => number,
  memoryView: () => DataView,
): RawWasmZevmNode {
  let api: ZevmWasmExports | undefined = initialApi
  let handle = initialHandle
  return {
    rpc(rawJson: string): string | null {
      if (!handle || api === undefined) throw new Error("ZEVM WASM backend is closed")
      const input = encoder.encode(rawJson)
      const ptr = alloc(8 + input.length)
      try {
        new Uint8Array(api.memory.buffer, ptr + 8, input.length).set(input)
        const status = api.zevm_node_rpc(handle, ptr + 8, input.length, ptr, ptr + 4)
        if (status !== 0) throw new Error(`ZEVM WASM RPC failed with status ${status}`)
        const view = memoryView()
        const resultPtr = view.getUint32(ptr, true)
        if (!resultPtr) return null
        const resultLen = view.getUint32(ptr + 4, true)
        try {
          return decoder.decode(new Uint8Array(api.memory.buffer, resultPtr, resultLen))
        } finally {
          api.zevm_node_free_response(resultPtr, resultLen)
        }
      } finally {
        api.zevm_free(ptr, 8 + input.length)
      }
    },
    close(): void {
      if (handle && api !== undefined) {
        api.zevm_node_destroy(handle)
      }
      handle = 0
      api = undefined
    },
  }
}
