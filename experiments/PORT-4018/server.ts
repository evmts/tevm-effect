// Local JSON-RPC server with an injected delay per HTTP request. Usage: node server.ts <delayMs> <jitterMs>
import { createServer } from "node:http"
import { engineRuntime, localRpc, makeChain, stockSimulate } from "./fixture.ts"

const delay = Number(process.argv[2] ?? 50)
const jitter = Number(process.argv[3] ?? 0)
const chain = makeChain()
const runtime = engineRuntime()
const accessLists = new Map<string, unknown>()

let seed = 7
const random = (): number => {
  seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0
  return (seed >>> 8) / 2 ** 24
}

// Stands in for a full node's eth_createAccessList. The answer is cached, and the bench asks once
// before timing, so the rival arm is not charged for this process computing it.
async function accessList(params: ReadonlyArray<any>): Promise<unknown> {
  const key = JSON.stringify([params[0].from, params[0].to, params[0].data, params[1]])
  const cached = accessLists.get(key)
  if (cached !== undefined) return cached
  const local = localRpc(chain)
  await runtime.runPromise(
    stockSimulate({ blockNumber: BigInt(params[1]), from: params[0].from, to: params[0].to, data: params[0].data }, local.client),
  )
  const entries = new Map<string, Array<string>>()
  for (const call of local.calls) {
    const at = call.indexOf(":")
    const [account, slot] = JSON.parse(call.slice(at + 1))
    if (call.startsWith("eth_getCode")) entries.set(account, entries.get(account) ?? [])
    if (call.startsWith("eth_getStorageAt")) entries.set(account, [...(entries.get(account) ?? []), slot])
  }
  const result = { accessList: [...entries].map(([address, storageKeys]) => ({ address, storageKeys })), gasUsed: "0x0" }
  accessLists.set(key, result)
  return result
}

async function answer({ id, method, params }: { id: number; method: string; params: ReadonlyArray<unknown> }) {
  try {
    const result = method === "eth_createAccessList" ? await accessList(params) : chain.read(method, params)
    return { jsonrpc: "2.0", id, result }
  } catch (cause) {
    return { jsonrpc: "2.0", id, error: { code: -32601, message: String(cause) } }
  }
}

const server = createServer((req, res) => {
  let body = ""
  req.on("data", (chunk) => body += chunk)
  req.on("end", async () => {
    const parsed = JSON.parse(body)
    const reply = JSON.stringify(Array.isArray(parsed) ? await Promise.all(parsed.map(answer)) : await answer(parsed))
    setTimeout(() => {
      res.setHeader("content-type", "application/json")
      res.end(reply)
    }, delay + random() * jitter)
  })
})
server.listen(0, "127.0.0.1", () => {
  const address = server.address()
  if (typeof address === "object" && address !== null) process.send?.(address.port)
})
process.on("disconnect", () => process.exit(0))
