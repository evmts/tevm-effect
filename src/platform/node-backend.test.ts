import { describe, expect, it } from "vitest"
import { createNativeNodeWithFallback, type RawZevmNativeConfig } from "./node-backend.ts"

const legacyMessage = "invalid node configuration or native initialization failed"
const legacyError = Object.assign(new Error(legacyMessage), { code: "ZEVM_INIT_FAILED" })

function fixture(version: string, error: Error) {
  const attempts: RawZevmNativeConfig[] = []
  class NativeNode {
    constructor(config: RawZevmNativeConfig = {}) {
      attempts.push(config)
      if (config.hardfork !== undefined) throw error
    }
    rpc() {
      return null
    }
    close() {}
  }
  return { NativeNode, version: () => version, attempts }
}

describe("Native node hardfork fallback", () => {
  const config = { chain_id: 1, hardfork: "cancun" }

  it("retries the legacy configuration rejection with only chain_id", () => {
    const mod = fixture("0.1.0", legacyError)
    createNativeNodeWithFallback(mod, config, false)
    expect(mod.attempts).toEqual([config, { chain_id: 1 }])
  })

  it.each([
    ["0.2.0", legacyError],
    ["0.1.0", new Error("unsupported hardfork")],
    ["0.1.0", Object.assign(new Error("allocation failed"), { code: "ZEVM_INIT_FAILED" })],
    ["0.1.0", new Error(legacyMessage)],
  ] as const)("preserves the original constructor error on %s with %s", (version, error) => {
    const mod = fixture(version, error)
    expect(() => createNativeNodeWithFallback(mod, config, false)).toThrow(error)
    expect(mod.attempts).toEqual([config])
  })

  it("does not mask the constructor failure if version lookup fails", () => {
    const mod = fixture("0.1.0", legacyError)
    mod.version = () => {
      throw new Error("missing version")
    }
    expect(() => createNativeNodeWithFallback(mod, config, false)).toThrow(legacyError)
    expect(mod.attempts).toEqual([config])
  })

  it("never retries a full-client request", () => {
    const mod = fixture("0.1.0", legacyError)
    const diskConfig = { ...config, datadir: "/data" }
    expect(() => createNativeNodeWithFallback(mod, diskConfig, true)).toThrow(legacyError)
    expect(mod.attempts).toEqual([diskConfig])
  })
})
