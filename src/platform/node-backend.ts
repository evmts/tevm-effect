// Node.js platform adapter for @evmts/zevm native Node-API bindings.
// Kept strictly in a .ts platform module so core .vibe modules remain 100% platform-agnostic.

import { existsSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, resolve } from "node:path"
import { pathToFileURL } from "node:url"

export interface RawZevmNativeNode {
  rpc(request: string): string | null
  close(): void
}

export interface RawZevmLightClient {
  syncStep(): number
  status(): number
  lastError(): string | null
  getBalance(address: string, blockNumber?: number): string
  getTransactionCount(address: string, blockNumber?: number): string
  getCode(address: string, blockNumber?: number): string
  getStorage(address: string, slot: string, blockNumber?: number): string
  close(): void
}

export interface RawZevmNativeConfig {
  chain_id?: number
  hardfork?: string
  datadir?: string
  storage_engine?: "flat_lsm" | "legacy_disk"
  cache_mb?: number
  history_retention?: number
  era1_dir?: string
  genesis_alloc_path?: string
  allow_engine_methods?: boolean
}

export interface RawZevmModule {
  readonly version: () => string
  readonly abiVersion: () => number
  readonly NativeNode: new (config?: RawZevmNativeConfig) => RawZevmNativeNode
  readonly LightClient: new (
    network: number,
    beaconRpcUrl: string,
    executionRpcUrl: string,
  ) => RawZevmLightClient
}

export interface NodeZevmBackendOptions {
  /** Explicit path to an ESM @evmts/zevm entry module (e.g. "../zevm/npm/zevm/src/index.js"). */
  readonly modulePath?: string
  /** Explicit path to a compiled zevm.node native addon (sets ZEVM_NATIVE_PATH before import). */
  readonly addonPath?: string
}

const LIGHT_NETWORK_CODES: Record<string, number> = {
  mainnet: 0,
  sepolia: 1,
  holesky: 2,
  hoodi: 3,
}

/** @throws {never} */
export function networkNameToCode(network: string): number {
  return LIGHT_NETWORK_CODES[network] ?? 0
}

/** @throws {never} */
export function lightStatusCodeToName(code: number): "not_synced" | "syncing" | "synced" {
  if (code === 2) return "synced"
  if (code === 1) return "syncing"
  return "not_synced"
}

/**
 * Load the @evmts/zevm module dynamically.
 * Resolution order:
 *   1. Explicit `options.modulePath`
 *   2. `process.env.ZEVM_MODULE_PATH`
 *   3. Installed `@evmts/zevm` package
 */
export async function loadZevmModule(options: NodeZevmBackendOptions = {}): Promise<RawZevmModule> {
  if (options.addonPath !== undefined) {
    process.env["ZEVM_NATIVE_PATH"] = options.addonPath
  }

  const explicitPath = options.modulePath ?? process.env["ZEVM_MODULE_PATH"]
  if (explicitPath !== undefined && explicitPath.length > 0) {
    if (!existsSync(explicitPath)) {
      throw new Error(`ZEVM module not found at "${explicitPath}"`)
    }
    if (process.env["ZEVM_NATIVE_PATH"] === undefined) {
      const siblingNative = resolve(dirname(explicitPath), "..", "..", "..", "zig-out", "npm", "native", "zevm.node")
      if (existsSync(siblingNative)) {
        process.env["ZEVM_NATIVE_PATH"] = siblingNative
      }
    }
    const mod = (await import(pathToFileURL(explicitPath).href)) as Partial<RawZevmModule>
    assertValidZevmModule(mod, explicitPath)
    return mod
  }

  try {
    const mod: Partial<RawZevmModule> = await import("@evmts/zevm")
    assertValidZevmModule(mod, "@evmts/zevm")
    return mod
  } catch (esmErr) {
    try {
      const req = createRequire(import.meta.url)
      const mod = req("@evmts/zevm") as Partial<RawZevmModule>
      assertValidZevmModule(mod, "@evmts/zevm")
      return mod
    } catch {
      const detail = esmErr instanceof Error ? esmErr.message : String(esmErr)
      throw new Error(
        `Failed to load @evmts/zevm native bindings (${detail}). `
          + `Install @evmts/zevm or pass { modulePath } / ZEVM_MODULE_PATH.`,
      )
    }
  }
}

function assertValidZevmModule(mod: Partial<RawZevmModule>, source: string): asserts mod is RawZevmModule {
  if (typeof mod.NativeNode !== "function") {
    throw new Error(`Module loaded from "${source}" does not export NativeNode`)
  }
}

function isLegacyBinding(mod: Pick<RawZevmModule, "version">): boolean {
  try {
    return mod.version() === "0.1.0"
  } catch {
    // A missing or failing version query cannot establish eligibility for a retry.
    return false
  }
}

export function createNativeNodeWithFallback(
  mod: Pick<RawZevmModule, "NativeNode" | "version">,
  config: RawZevmNativeConfig,
  hasFullClientConfig: boolean,
): RawZevmNativeNode {
  try {
    return new mod.NativeNode(config)
  } catch (err) {
    // Both versions report ZEVM_INIT_FAILED. Only 0.1.0 rejects the hardfork key itself.
    if (
      !hasFullClientConfig && config.hardfork !== undefined &&
      err instanceof Error && "code" in err && err.code === "ZEVM_INIT_FAILED" &&
      err.message === "invalid node configuration or native initialization failed" &&
      isLegacyBinding(mod)
    ) {
      const fallback: { chain_id?: number } = {}
      if (config.chain_id !== undefined) fallback.chain_id = config.chain_id
      return new mod.NativeNode(fallback)
    }
    throw err
  }
}
