import type { CallRequestInput, CallState } from "./wasm-call-abi.ts"

// Match the wire codec's optional prefix without losing an odd final nibble.
function validBytes(value: string, width?: number): boolean {
  if (typeof value !== "string") return false
  const body = value.startsWith("0x") || value.startsWith("0X") ? value.slice(2) : value
  if (width !== undefined && body.length !== width * 2) return false
  return body.length % 2 === 0 && !/[^0-9a-fA-F]/.test(body)
}

/** Return the first invalid field before decoding a simulation or transaction. @throws {never} */
export function invalidTransactionHex(from?: string, to?: string, data?: string): string | undefined {
  if (from !== undefined && !validBytes(from, 20)) return "from"
  if (to !== undefined && !validBytes(to, 20)) return "to"
  if (data !== undefined && !validBytes(data)) return "data"
  return undefined
}

/** Check every hex field before the ABI packs variable-size and fixed-size values together. @throws {never} */
export function invalidCallHex(call: CallRequestInput, state: CallState): string | undefined {
  if (!validBytes(call.caller, 20)) return "caller"
  if (!validBytes(call.to, 20)) return "to"
  if (!validBytes(call.input)) return "input"
  if (!validBytes(call.env.origin, 20)) return "env.origin"
  if (!validBytes(call.env.coinbase, 20)) return "env.coinbase"
  if (!validBytes(call.env.prevRandao, 32)) return "env.prevRandao"
  for (const hash of call.env.blobHashes) {
    if (!validBytes(hash, 32)) return "env.blobHashes"
  }
  for (const entry of call.accessList) {
    if (!validBytes(entry.address, 20)) return "accessList.address"
  }
  for (const account of state.accounts) {
    if (!validBytes(account.address, 20)) return "state.accounts.address"
    if (!validBytes(account.codeHash, 32)) return "state.accounts.codeHash"
  }
  for (const slot of state.storage) {
    if (!validBytes(slot.address, 20)) return "state.storage.address"
  }
  for (const code of state.codes) {
    if (!validBytes(code.hash, 32)) return "state.codes.hash"
    if (!validBytes(code.code)) return "state.codes.code"
  }
  for (const block of state.blockHashes) {
    if (!validBytes(block.hash, 32)) return "state.blockHashes.hash"
  }
  return undefined
}
