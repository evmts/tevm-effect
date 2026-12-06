declare module "@evmts/zevm" {
  export interface NativeNodeConfig {
    readonly chain_id?: number
    readonly hardfork?: string
    readonly datadir?: string
    readonly storage_engine?: "flat_lsm" | "legacy_disk"
    readonly cache_mb?: number
    readonly history_retention?: number
    readonly era1_dir?: string
    readonly genesis_alloc_path?: string
    readonly allow_engine_methods?: boolean
  }

  export class NativeNode {
    constructor(config?: NativeNodeConfig)
    rpc(request: string): string | null
    close(): void
  }

  export class LightClient {
    constructor(network: number, beaconRpcUrl: string, executionRpcUrl: string)
    syncStep(): number
    status(): number
    lastError(): string | null
    getBalance(address: string, blockNumber?: number): string
    getTransactionCount(address: string, blockNumber?: number): string
    getCode(address: string, blockNumber?: number): string
    getStorage(address: string, slot: string, blockNumber?: number): string
    close(): void
  }

  export function version(): string
  export function abiVersion(): number
  export function errorMessage(code: number): string
  export function networkName(network: number): string
}
