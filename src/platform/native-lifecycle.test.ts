import { describe, expect, it, vi } from "vitest"
import { closeOnce } from "./close.ts"
import {
  createNativeNodeWithFallback,
  lightStatusCodeToName,
  networkNameToCode,
  type RawZevmNativeConfig,
} from "./node-backend.ts"

describe("native handle ownership", () => {
  it("never retries a claimed handle even if its first close throws", () => {
    const failure = new TypeError("cleanup failed")
    const handle = {
      close: vi.fn(() => {
        throw failure
      }),
    }
    expect(() => closeOnce(handle)).toThrow(failure)
    closeOnce(handle)
    expect(handle.close).toHaveBeenCalledTimes(1)
  })

  it("treats distinct handles using the same close function independently", () => {
    const close = vi.fn()
    const a = { close }
    const b = { close }
    closeOnce(a)
    closeOnce(b)
    closeOnce(a)
    expect(close).toHaveBeenCalledTimes(2)
  })

  it("preserves the native method receiver without adding properties to a frozen handle", () => {
    const handle = Object.freeze({
      close() {
        expect(this).toBe(handle)
      },
    })
    closeOnce(handle)
    expect(Object.keys(handle)).toEqual(["close"])
  })
})

function binding(failures: readonly Error[]) {
  const attempts: RawZevmNativeConfig[] = []
  class NativeNode {
    constructor(config: RawZevmNativeConfig = {}) {
      attempts.push(config)
      const failure = failures[attempts.length - 1]
      if (failure) throw failure
    }
    rpc() {
      return null
    }
    close() {}
  }
  return { attempts, NativeNode, version: vi.fn(() => "0.1.0") }
}

const legacy = Object.assign(new TypeError("invalid node configuration or native initialization failed"), {
  code: "ZEVM_INIT_FAILED",
})

describe("native configuration negotiation", () => {
  it("never probes the version if the full configuration succeeds", () => {
    const mod = binding([])
    const config = { chain_id: 42, hardfork: "osaka", allow_engine_methods: false }
    const node = createNativeNodeWithFallback(mod, config, true)
    expect(node).toBeInstanceOf(mod.NativeNode)
    expect(mod.attempts).toEqual([config])
    expect(mod.version).not.toHaveBeenCalled()
  })

  it("does not retry a chain-only constructor failure on a legacy binding", () => {
    const mod = binding([legacy])
    const config = { chain_id: 42 }
    expect(() => createNativeNodeWithFallback(mod, config, false)).toThrow(legacy)
    expect(mod.attempts).toEqual([config])
    expect(mod.version).not.toHaveBeenCalled()
  })

  it("omits chain_id entirely when retrying an unpinned chain configuration", () => {
    const mod = binding([legacy])
    const config = Object.freeze({ hardfork: "cancun" })
    createNativeNodeWithFallback(mod, config, false)
    expect(mod.attempts).toStrictEqual([config, {}])
  })

  it("surfaces the second initialization failure instead of retrying recursively", () => {
    const second = new TypeError("missing runtime")
    const mod = binding([legacy, second])
    const config = { hardfork: "cancun", chain_id: 900 }
    expect(() => createNativeNodeWithFallback(mod, config, false)).toThrow(second)
    expect(mod.attempts).toHaveLength(2)
    expect(mod.version).toHaveBeenCalledTimes(1)
  })
})

describe("light client ABI translation", () => {
  it("maps known networks to distinct native codes in ABI order", () => {
    expect(["mainnet", "sepolia", "holesky", "hoodi"].map(networkNameToCode)).toEqual([0, 1, 2, 3])
  })

  it("uses the default network for an unrecognized local preset", () => {
    expect(networkNameToCode("local")).toBe(networkNameToCode("mainnet"))
  })

  it("distinguishes progress from readiness and treats unknown statuses as unsynchronized", () => {
    expect([0, 1, 2, 99].map(lightStatusCodeToName)).toEqual(["not_synced", "syncing", "synced", "not_synced"])
  })
})
