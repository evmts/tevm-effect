// Deterministic local chain for PORT-4018: compiles contracts.sol, derives storage for any block,
// and answers the JSON-RPC reads that fork simulation makes. No public endpoint is contacted.

import { hashHex } from "@tevm/voltaire/Keccak256"
import {
  forkSimulate,
  type ForkSimulateParams,
  ReplayMeterLive,
  ReplayRpc,
  type ReplayRpcClient,
  wasmCallEngine,
  WasmSource,
} from "@tevm/effect/replay"
import { Effect, ManagedRuntime } from "effect"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"

const require = createRequire(import.meta.url)

const word = (n: bigint): string => n.toString(16).padStart(64, "0")
const keccak = (body: string): bigint => BigInt(`0x${Buffer.from(hashHex(`0x${body}`)).toString("hex")}`)
const mapSlot = (key: bigint, slot: bigint): bigint => keccak(word(key) + word(slot))
const selector = (signature: string): string =>
  Buffer.from(hashHex(`0x${Buffer.from(signature).toString("hex")}`)).toString("hex").slice(0, 8)
export const encode = (signature: string, ...args: ReadonlyArray<bigint>): string =>
  `0x${selector(signature)}${args.map(word).join("")}`
export const addr = (n: bigint): string => `0x${n.toString(16).padStart(40, "0")}`

type Contract = "Proxy" | "Token" | "Pool" | "Fees" | "Router" | "Adverse"

function compile(): Record<Contract, string> {
  const solc = require("solc")
  const source = readFileSync(fileURLToPath(new URL("./contracts.sol", import.meta.url)), "utf8")
  const output = JSON.parse(solc.compile(JSON.stringify({
    language: "Solidity",
    sources: { "contracts.sol": { content: source } },
    settings: {
      evmVersion: "cancun",
      optimizer: { enabled: true },
      outputSelection: { "*": { "*": ["evm.deployedBytecode.object"] } },
    },
  })))
  const errors = (output.errors ?? []).filter((e: { severity: string }) => e.severity === "error")
  if (errors.length > 0) throw new Error(errors.map((e: { formattedMessage: string }) => e.formattedMessage).join("\n"))
  // Unreachable trailing bytes bring the contracts near the size of deployed DeFi code.
  const pad = (name: Contract, bytes: number): string => {
    const code: string = output.contracts["contracts.sol"][name].evm.deployedBytecode.object
    let tail = ""
    for (let i = 0; tail.length < bytes * 2; i++) tail += word(keccak(word(BigInt(i))))
    return `0x${code}${tail.slice(0, bytes * 2)}`
  }
  return {
    Proxy: pad("Proxy", 500),
    Token: pad("Token", 9_000),
    Pool: pad("Pool", 18_000),
    Fees: pad("Fees", 2_000),
    Router: pad("Router", 18_000),
    Adverse: pad("Adverse", 0),
  }
}

export const ROUTER = 0x1000n
const ROUTER_IMPL = 0x1001n
const TOKEN_IMPL = 0x1002n
const FEES = 0x1003n
export const ADVERSE = 0x1004n
export const token = (i: bigint): bigint => 0x2000n + i
export const pool = (i: bigint): bigint => 0x3000n + i
export const user = (i: bigint): bigint => 0xa0000000000000000000000000000000000000n + i

export const POOLS = 8n
export const USERS = 40n
const CHASE = 24n
const LIST = 60n

export interface Reserves {
  readonly a: bigint
  readonly b: bigint
  readonly fee: bigint
}
export const reserves = (i: bigint, block: bigint): Reserves => ({
  a: 10n ** 24n + ((block * 37n + i * 11n) % 97n) * 10n ** 21n,
  b: 2n * 10n ** 24n - ((block * 53n + i * 7n) % 89n) * 10n ** 21n,
  fee: 30n,
})
export const quote = (r: Reserves, amount: bigint): bigint => {
  const net = amount * (10_000n - r.fee)
  return (net * r.b) / (r.a * 10_000n + net)
}
export const userBalance = (u: bigint, block: bigint): bigint => (u % 5n === 4n ? 5n : 10n ** 21n + block * 1_000n + u)

export interface Chain {
  readonly read: (method: string, params: ReadonlyArray<unknown>) => unknown
}

export function makeChain(): Chain {
  const compiled = compile()
  const code = new Map<string, string>([
    [addr(ROUTER), compiled.Proxy],
    [addr(ROUTER_IMPL), compiled.Router],
    [addr(TOKEN_IMPL), compiled.Token],
    [addr(FEES), compiled.Fees],
    [addr(ADVERSE), compiled.Adverse],
  ])
  const slots = new Map<string, (block: bigint) => bigint>()
  const put = (account: bigint, slot: bigint, value: bigint | ((block: bigint) => bigint)): void => {
    slots.set(`${addr(account)}:${slot.toString(16)}`, typeof value === "bigint" ? () => value : value)
  }
  put(ROUTER, 0n, ROUTER_IMPL)
  for (let i = 0n; i < POOLS; i++) {
    const [a, b] = [token(i), token(i + 1n)]
    code.set(addr(pool(i)), compiled.Pool)
    put(ROUTER, mapSlot(i, 1n), pool(i))
    put(pool(i), 0n, a)
    put(pool(i), 1n, b)
    put(pool(i), 2n, (block) => reserves(i, block).a)
    put(pool(i), 3n, (block) => reserves(i, block).b)
    put(pool(i), 4n, FEES)
    put(FEES, mapSlot(pool(i), 0n), 30n)
    put(a, mapSlot(pool(i), 1n), (block) => reserves(i, block).a)
    put(b, mapSlot(pool(i), 1n), (block) => reserves(i, block).b)
  }
  for (let t = 0n; t <= POOLS; t++) {
    code.set(addr(token(t)), compiled.Proxy)
    put(token(t), 0n, TOKEN_IMPL)
    for (let u = 0n; u < USERS; u++) {
      put(token(t), mapSlot(user(u), 1n), (block) => userBalance(u, block))
      for (let i = 0n; i < POOLS; i++) {
        put(token(t), mapSlot(pool(i), BigInt(mapSlot(user(u), 2n))), 10n ** 30n)
      }
    }
  }
  // The chase takes a different path at every block, so remembered pointers are always stale.
  put(ADVERSE, 0n, (block) => (block + 1n) << 32n)
  put(ADVERSE, 1n, LIST)
  const listBase = keccak(word(1n))
  for (let i = 0n; i < LIST; i++) put(ADVERSE, listBase + i, (block) => block + i)

  const storage = (account: string, slot: bigint, block: bigint): bigint => {
    const base = (block + 1n) << 32n
    if (account === addr(ADVERSE) && slot >= base && slot < base + CHASE) return slot + 1n
    return slots.get(`${account}:${slot.toString(16)}`)?.(block) ?? 0n
  }

  return {
    read: (method, params) => {
      const at = method === "eth_getStorageAt" ? BigInt(String(params[2])) : 0n
      const account = String(params[0])
      switch (method) {
        case "eth_chainId":
          return "0x1"
        case "eth_getBlockByNumber": {
          const number = BigInt(account)
          return {
            number: account,
            hash: `0x${word(keccak(word(number)))}`,
            timestamp: `0x${(1_790_000_000n + number * 12n).toString(16)}`,
            gasLimit: "0x1c9c380",
            miner: addr(0xfeen),
            mixHash: `0x${word(number)}`,
            baseFeePerGas: "0x3b9aca00",
            transactions: [],
          }
        }
        case "eth_getBalance":
          return "0xde0b6b3a7640000"
        case "eth_getTransactionCount":
          return "0x1"
        case "eth_getCode":
          return code.get(account) ?? "0x"
        case "eth_getStorageAt":
          return `0x${word(storage(account, BigInt(String(params[1])), at))}`
        default:
          throw new Error(`the method ${method} does not exist/is not available`)
      }
    },
  }
}

export const swapCall = (
  block: bigint,
  from: bigint,
  poolId: bigint,
  to: bigint,
  amount: bigint,
  minOut = 0n,
): ForkSimulateParams => ({
  blockNumber: block,
  from: addr(user(from)),
  to: addr(ROUTER),
  data: encode("swap(uint256,address,uint256,uint256)", poolId, to, amount, minOut),
})
export const chaseCall = (block: bigint): ForkSimulateParams => ({
  blockNumber: block,
  from: addr(user(0n)),
  to: addr(ADVERSE),
  data: encode("chase(uint256)", CHASE),
})
export const sumCall = (block: bigint): ForkSimulateParams => ({ ...chaseCall(block), data: encode("sum()") })
export const spinCall = (block: bigint): ForkSimulateParams => ({ ...chaseCall(block), data: encode("spinUnlessReady()") })

export const engineRuntime = () =>
  ManagedRuntime.make(wasmCallEngine(WasmSource.Bytes({
    bytes: readFileSync(fileURLToPath(import.meta.resolve("@tevm/effect/zevm-call.wasm"))),
  })))

export const stockSimulate = (params: ForkSimulateParams, rpc: ReplayRpcClient) =>
  forkSimulate(params).pipe(Effect.provideService(ReplayRpc, rpc), Effect.provide(ReplayMeterLive))

/** In-process RPC with a request counter and an optional fault hook. */
export function localRpc(chain: Chain, fault?: (method: string, params: ReadonlyArray<unknown>) => boolean) {
  const calls: Array<string> = []
  const client: ReplayRpcClient = {
    request: <T>(method: string, params: ReadonlyArray<unknown> = []) =>
      Effect.try({
        try: () => {
          calls.push(`${method}:${JSON.stringify(params)}`)
          if (fault?.(method, params) === true) throw new Error("upstream unavailable")
          return chain.read(method, params) as T
        },
        catch: (cause) => cause,
      }),
  }
  return { client, calls }
}
