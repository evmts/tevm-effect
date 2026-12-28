// RPC quantities can be decoded by an injected client already. Preserve nonnegative
// safe integers and bigints without coercing malformed values to zero.
/** @throws {never} */
export function rpcQuantity(value: unknown, bytes = 32): boolean {
  if (typeof value === "string") {
    return value.length <= bytes * 2 + 2 && /^0x[0-9a-f]+$/i.test(value)
  }
  if (typeof value === "number" && Number.isSafeInteger(value)) value = BigInt(value)
  return typeof value === "bigint" && value >= 0n && value < (1n << BigInt(bytes * 8))
}

/** @throws {never} */
export function rpcBytes(value: unknown, bytes?: number): value is string {
  if (typeof value !== "string" || value.length % 2 !== 0) return false
  if (bytes !== undefined && value.length !== bytes * 2 + 2) return false
  return /^0x[0-9a-f]*$/i.test(value)
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function validAccessList(value: unknown): boolean {
  if (!Array.isArray(value)) return false
  for (const item of value) {
    if (!record(item) || !rpcBytes(item.address, 20)) return false
    if (!Array.isArray(item.storageKeys) || !item.storageKeys.every((key) => rpcBytes(key, 32))) return false
  }
  return true
}

function validTransaction(tx: unknown): boolean {
  if (!record(tx) || !rpcBytes(tx.hash, 32) || typeof tx.from !== "string") return false
  if (tx.to != null && typeof tx.to !== "string") return false
  if (tx.input !== undefined && typeof tx.input !== "string") return false
  if (tx.type !== undefined && !rpcQuantity(tx.type, 1)) return false
  if (tx.gas !== undefined && !rpcQuantity(tx.gas, 8)) return false
  if (tx.nonce !== undefined && !rpcQuantity(tx.nonce, 8)) return false
  if (tx.value !== undefined && !rpcQuantity(tx.value)) return false
  for (const fee of [tx.gasPrice, tx.maxFeePerGas, tx.maxPriorityFeePerGas, tx.mint]) {
    if (fee != null && !rpcQuantity(fee)) return false
  }
  if (tx.accessList != null && !validAccessList(tx.accessList)) return false
  const hashes = tx.blobVersionedHashes
  if (hashes != null && (!Array.isArray(hashes) || !hashes.every((hash) => rpcBytes(hash, 32)))) return false
  if (tx.authorizationList != null && !Array.isArray(tx.authorizationList)) return false
  return true
}

/** Full transaction responses must preserve every entry in order. Header-only reads allow hashes. @throws {never} */
export function validTransactionList(block: unknown): boolean {
  if (!record(block)) return true // A missing block is reported separately as BlockNotFound.
  return Array.isArray(block.transactions) && block.transactions.every(validTransaction)
}
