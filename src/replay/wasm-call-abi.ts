// Stateless call-level ZEVM WASM binary ABI v1 encoder, decoder, and WebAssembly runner.
// Zero node:* imports — runs natively in Cloudflare Workers (precompiled WebAssembly.Module),
// browsers, and Node.js.

export const ABI_VERSION = 1
export const REQUEST_MAGIC = 0x5152565a // "ZVRQ" LE
export const RESPONSE_MAGIC = 0x5352565a // "ZVRS" LE
export const HEADER_BYTES = 16
export const ENV_FIXED_BYTES = 208
export const CALL_FIXED_BYTES = 120
export const ACCOUNT_BYTES = 93
export const SLOT_BYTES = 84
export const SLOT_KEY_BYTES = 52
export const BLOCK_HASH_BYTES = 40
export const TRACE_STEP_FIXED_BYTES = 38

export const FLAG_TRACE = 1
export const FLAG_TRACE_MEMORY = 2
export const FLAG_TRACE_NO_STACK = 4
export const FLAG_TRACE_CALL_MEMORY = 8
export const ENV_FEATURE_P256VERIFY = 1
export const ENV_FEATURE_B20_SHIFT = 1
export const ENV_FEATURE_B20_MASK = 6
export const ACCOUNT_STORAGE_COMPLETE = 1
export const CHANGE_CREATED = 1
export const CHANGE_DELETED = 2
export const CHANGE_CODE = 4

export const KIND_DONE = 0
export const KIND_MISSING = 1
export const KIND_ERROR = 2

export const FEATURE_BN254 = 1
export const FEATURE_KZG = 2
export const FEATURE_BLS12_381 = 4
export const FEATURE_P256VERIFY = 8
export const FEATURE_TRACE = 16
export const FEATURE_B20 = 32
export const FEATURE_TRACE_CALL_MEMORY = 64

export const MAX_REQUEST_BYTES = 134_217_728
export const MAX_INPUT_BYTES = 4_194_304
export const MAX_BLOB_HASHES = 4096
export const DEFAULT_TRACE_LIMIT = 100_000
export const MAX_TRACE_LIMIT = 1_000_000

export const HARDFORKS = [
  "frontier", "homestead", "tangerine", "spurious", "byzantium", "constantinople", "istanbul",
  "berlin", "london", "merge", "shanghai", "cancun", "prague", "osaka",
] as const
export type CallHardfork = (typeof HARDFORKS)[number]

export const CALL_KINDS = ["call", "staticcall", "create", "create2"] as const
export type CallKind = (typeof CALL_KINDS)[number]

export const EXEC_STATUSES = ["success", "revert", "halt"] as const
export type ExecStatus = (typeof EXEC_STATUSES)[number]

export const HALT_REASONS = [
  "none", "outOfGas", "invalidOpcode", "stackUnderflow", "stackOverflow", "invalidJump",
  "writeProtection", "callDepth", "insufficientBalance", "createCollision", "codeSizeExceeded",
  "initcodeSizeExceeded", "invalidCodePrefix", "returnDataOutOfBounds", "nonceOverflow", "precompileFailed",
  "precompileUnavailable", "other",
] as const
export type HaltReason = (typeof HALT_REASONS)[number]

export const ENGINE_ERRORS = [
  "ok", "badMagic", "badVersion", "truncated", "badEnum", "unsorted", "limit",
  "outOfMemory", "internal", "trailingBytes", "unsupported",
] as const
export type EngineErrorName = (typeof ENGINE_ERRORS)[number]

export type B20Version = 0 | 1 | 2 | 3
export type WasmModule = WebAssembly.Module

export interface CallEngineInfo {
  readonly name: string
  readonly abiVersion: number
  readonly features: number
}

export interface CallEnv {
  readonly hardfork: CallHardfork
  readonly p256Verify: boolean
  readonly b20: B20Version
  readonly chainId: bigint
  readonly blockNumber: bigint
  readonly timestamp: bigint
  readonly blockGasLimit: bigint
  readonly coinbase: string
  readonly prevRandao: string
  readonly baseFee: bigint
  readonly blobBaseFee: bigint
  readonly origin: string
  readonly gasPrice: bigint
  readonly blobHashes: ReadonlyArray<string>
}

export interface CallAccessListEntry {
  readonly address: string
  readonly storageKeys: ReadonlyArray<bigint>
}

export interface CallTraceOptions {
  readonly memory: boolean
  readonly callMemory?: boolean
  readonly stack: boolean
  readonly limit: number
}

export interface CallRequestInput {
  readonly kind: CallKind
  readonly caller: string
  readonly to: string
  readonly value: bigint
  readonly gas: bigint
  readonly input: string
  readonly salt: bigint
  readonly accessList: ReadonlyArray<CallAccessListEntry>
  readonly env: CallEnv
  readonly trace: CallTraceOptions | undefined
}

export interface CallAccount {
  readonly address: string
  readonly nonce: bigint
  readonly balance: bigint
  readonly codeHash: string
  readonly storageComplete: boolean
}

export interface CallSlot {
  readonly address: string
  readonly slot: bigint
  readonly value: bigint
}

export interface CallCode {
  readonly hash: string
  readonly code: string
}

export interface CallBlockHash {
  readonly number: bigint
  readonly hash: string
}

export interface CallState {
  readonly accounts: ReadonlyArray<CallAccount>
  readonly storage: ReadonlyArray<CallSlot>
  readonly codes: ReadonlyArray<CallCode>
  readonly blockHashes: ReadonlyArray<CallBlockHash>
}

export interface CallLog {
  readonly address: string
  readonly topics: ReadonlyArray<string>
  readonly data: string
}

export interface AccountChange {
  readonly address: string
  readonly nonce: bigint
  readonly balance: bigint
  readonly codeHash: string
  readonly created: boolean
  readonly deleted: boolean
  readonly codeChanged: boolean
}

export interface CallStateDiff {
  readonly accounts: ReadonlyArray<AccountChange>
  readonly storage: ReadonlyArray<CallSlot>
  readonly codes: ReadonlyArray<CallCode>
}

export interface SlotKey {
  readonly address: string
  readonly slot: bigint
}

export interface CallTraceStep {
  readonly pc: number
  readonly op: number
  readonly error: HaltReason
  readonly depth: number
  readonly gas: bigint
  readonly gasCost: bigint
  readonly refund: bigint
  readonly memSize: number
  readonly stack: ReadonlyArray<bigint>
  readonly memory: string
}

export interface CallTraceData {
  readonly truncated: boolean
  readonly steps: ReadonlyArray<CallTraceStep>
}

export interface CallMissing {
  readonly accounts: ReadonlyArray<string>
  readonly storageSlots: ReadonlyArray<SlotKey>
  readonly codeHashes: ReadonlyArray<string>
  readonly blockHashes: ReadonlyArray<bigint>
}

export interface CallDoneOutcome {
  readonly _tag: "Done"
  readonly status: ExecStatus
  readonly haltReason: HaltReason
  readonly gasUsed: bigint
  readonly gasRefund: bigint
  readonly output: string
  readonly createdAddress: string | undefined
  readonly logs: ReadonlyArray<CallLog>
  readonly stateDiff: CallStateDiff
  readonly accessed: { readonly addresses: ReadonlyArray<string>; readonly slots: ReadonlyArray<SlotKey> }
  readonly trace: CallTraceData | undefined
}

export interface CallMissingOutcome extends CallMissing {
  readonly _tag: "Missing"
}

export type CallOutcome = CallDoneOutcome | CallMissingOutcome

export type DecodeOutcomeResult =
  | { readonly ok: true; readonly outcome: CallOutcome }
  | {
    readonly ok: false
    readonly kind: "rejected"
    readonly code: number
    readonly name: EngineErrorName | "unknown"
    readonly message: string
  }
  | { readonly ok: false; readonly kind: "malformed"; readonly offset: number; readonly reason: string }

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000"
const HEX_DIGITS = "0123456789abcdef"
const BYTE_HEX: ReadonlyArray<string> = Array.from({ length: 256 }, (_, i) => HEX_DIGITS[i >> 4]! + HEX_DIGITS[i & 15]!)
const textDecoder = new TextDecoder()

function nibble(code: number): number {
  if (code >= 48 && code <= 57) return code - 48
  if (code >= 97 && code <= 102) return code - 87
  if (code >= 65 && code <= 70) return code - 55
  return 0
}

function hexByteLength(hex: string): number {
  const start = hex.startsWith("0x") || hex.startsWith("0X") ? 2 : 0
  return Math.max(0, Math.floor((hex.length - start) / 2))
}

function writeHexBytes(buf: Uint8Array, offset: number, hex: string): number {
  const start = hex.startsWith("0x") || hex.startsWith("0X") ? 2 : 0
  const len = Math.max(0, Math.floor((hex.length - start) / 2))
  for (let i = 0; i < len; i++) {
    const at = start + i * 2
    buf[offset + i] = (nibble(hex.charCodeAt(at)) << 4) | nibble(hex.charCodeAt(at + 1))
  }
  return len
}

function readHexBytes(buf: Uint8Array, offset: number, len: number): string {
  let out = "0x"
  for (let i = 0; i < len; i++) {
    out += BYTE_HEX[buf[offset + i]!]!
  }
  return out
}

class WireSink {
  buf: Uint8Array
  view: DataView
  offset = 0

  constructor(initialCapacity: number) {
    this.buf = new Uint8Array(Math.max(64, initialCapacity))
    this.view = new DataView(this.buf.buffer)
  }

  private ensure(extra: number): void {
    const needed = this.offset + extra
    if (needed <= this.buf.length) return
    let next = this.buf.length * 2
    while (next < needed) next *= 2
    const grown = new Uint8Array(next)
    grown.set(this.buf.subarray(0, this.offset))
    this.buf = grown
    this.view = new DataView(grown.buffer)
  }

  u8(v: number): void {
    this.ensure(1)
    this.buf[this.offset++] = v & 0xff
  }

  u16(v: number): void {
    this.ensure(2)
    this.view.setUint16(this.offset, v, true)
    this.offset += 2
  }

  u32(v: number): void {
    this.ensure(4)
    this.view.setUint32(this.offset, v >>> 0, true)
    this.offset += 4
  }

  patchU32(at: number, v: number): void {
    this.view.setUint32(at, v >>> 0, true)
  }

  u64(v: bigint): void {
    this.ensure(8)
    this.view.setBigUint64(this.offset, v, true)
    this.offset += 8
  }

  u256(v: bigint): void {
    this.ensure(32)
    let x = v
    for (let i = 31; i >= 0; i--) {
      this.buf[this.offset + i] = Number(x & 0xffn)
      x >>= 8n
    }
    this.offset += 32
  }

  hex(h: string): void {
    const len = hexByteLength(h)
    this.ensure(len)
    writeHexBytes(this.buf, this.offset, h)
    this.offset += len
  }

  finish(): Uint8Array {
    return this.buf.subarray(0, this.offset)
  }
}

class WireCursor {
  readonly buf: Uint8Array
  readonly view: DataView
  offset = 0
  failedAt = -1

  constructor(buf: Uint8Array) {
    this.buf = buf
    this.view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  }

  get ok(): boolean {
    return this.failedAt === -1
  }

  get remaining(): number {
    return this.buf.length - this.offset
  }

  private need(n: number): boolean {
    if (!this.ok) return false
    if (n < 0 || n > this.buf.length - this.offset) {
      this.failedAt = this.offset
      return false
    }
    return true
  }

  fits(count: number, each: number): boolean {
    if (!this.ok) return false
    if (count < 0 || each < 0 || count * each > this.buf.length - this.offset) {
      this.failedAt = this.offset
      return false
    }
    return true
  }

  u8(): number {
    if (!this.need(1)) return 0
    return this.buf[this.offset++]!
  }

  u16(): number {
    if (!this.need(2)) return 0
    const v = this.view.getUint16(this.offset, true)
    this.offset += 2
    return v
  }

  u32(): number {
    if (!this.need(4)) return 0
    const v = this.view.getUint32(this.offset, true)
    this.offset += 4
    return v
  }

  u64(): bigint {
    if (!this.need(8)) return 0n
    const v = this.view.getBigUint64(this.offset, true)
    this.offset += 8
    return v
  }

  u256(): bigint {
    if (!this.need(32)) return 0n
    // Whole 64-bit limbs: traces decode every stack word of every step through here.
    const at = this.offset
    const hi = (this.view.getBigUint64(at, false) << 64n) | this.view.getBigUint64(at + 8, false)
    const lo = (this.view.getBigUint64(at + 16, false) << 64n) | this.view.getBigUint64(at + 24, false)
    this.offset += 32
    return (hi << 128n) | lo
  }

  hex(len: number): string {
    if (!this.need(len)) return "0x"
    const s = readHexBytes(this.buf, this.offset, len)
    this.offset += len
    return s
  }

  bytes(len: number): Uint8Array {
    if (!this.need(len)) return new Uint8Array(0)
    const slice = this.buf.subarray(this.offset, this.offset + len)
    this.offset += len
    return slice
  }
}

function normalizeState(state: CallState): CallState {
  // Deduplicate and sort strictly ascending as required by ABI v1.
  const accountMap = new Map<string, CallAccount>()
  for (const a of state.accounts) {
    const addr = a.address.toLowerCase()
    accountMap.set(addr, { ...a, address: addr, codeHash: a.codeHash.toLowerCase() })
  }
  const accounts = [...accountMap.values()].sort((a, b) => (a.address < b.address ? -1 : a.address > b.address ? 1 : 0))

  const slotMap = new Map<string, CallSlot>()
  for (const s of state.storage) {
    const addr = s.address.toLowerCase()
    slotMap.set(`${addr}:${s.slot.toString(16)}`, { address: addr, slot: s.slot, value: s.value })
  }
  const storage = [...slotMap.values()].sort((a, b) => {
    if (a.address !== b.address) return a.address < b.address ? -1 : 1
    return a.slot < b.slot ? -1 : a.slot > b.slot ? 1 : 0
  })

  const codeMap = new Map<string, CallCode>()
  for (const c of state.codes) {
    const h = c.hash.toLowerCase()
    codeMap.set(h, { hash: h, code: c.code.toLowerCase() })
  }
  const codes = [...codeMap.values()].sort((a, b) => (a.hash < b.hash ? -1 : a.hash > b.hash ? 1 : 0))

  const blockMap = new Map<bigint, CallBlockHash>()
  for (const b of state.blockHashes) {
    blockMap.set(b.number, { number: b.number, hash: b.hash.toLowerCase() })
  }
  const blockHashes = [...blockMap.values()].sort((a, b) => (a.number < b.number ? -1 : a.number > b.number ? 1 : 0))

  return { accounts, storage, codes, blockHashes }
}

function canonicalAccessList(entries: ReadonlyArray<CallAccessListEntry>): ReadonlyArray<CallAccessListEntry> {
  const byAddr = new Map<string, Set<bigint>>()
  for (const entry of entries) {
    const addr = entry.address.toLowerCase()
    let keys = byAddr.get(addr)
    if (keys === undefined) {
      keys = new Set()
      byAddr.set(addr, keys)
    }
    for (const k of entry.storageKeys) keys.add(k)
  }
  return [...byAddr.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([address, keySet]) => ({
      address,
      storageKeys: [...keySet].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    }))
}

/** Encode a call + pre-state into binary ABI v1 request bytes. @throws {never} */
export function encodeCallRequest(call: CallRequestInput, state: CallState): Uint8Array {
  const normalized = normalizeState(state)
  const accessList = canonicalAccessList(call.accessList)

  let estimated =
    HEADER_BYTES + ENV_FIXED_BYTES + CALL_FIXED_BYTES + 20 +
    32 * call.env.blobHashes.length + hexByteLength(call.input) +
    ACCOUNT_BYTES * normalized.accounts.length +
    SLOT_BYTES * normalized.storage.length +
    BLOCK_HASH_BYTES * normalized.blockHashes.length
  for (const entry of accessList) estimated += 24 + 32 * entry.storageKeys.length
  for (const code of normalized.codes) estimated += 36 + hexByteLength(code.code)

  const s = new WireSink(estimated)
  const trace = call.trace
  const flags = trace === undefined
    ? 0
    : FLAG_TRACE |
      (trace.memory ? FLAG_TRACE_MEMORY : 0) |
      (trace.stack ? 0 : FLAG_TRACE_NO_STACK) |
      (trace.callMemory === true ? FLAG_TRACE_CALL_MEMORY : 0)

  s.u32(REQUEST_MAGIC)
  s.u16(ABI_VERSION)
  s.u16(flags)
  s.u32(0) // patched at end
  s.u32(trace === undefined ? 0 : trace.limit)

  const env = call.env
  s.u8(Math.max(0, HARDFORKS.indexOf(env.hardfork)))
  s.u8((env.p256Verify ? ENV_FEATURE_P256VERIFY : 0) | (env.b20 << ENV_FEATURE_B20_SHIFT))
  s.u16(0)
  s.u64(env.chainId)
  s.u64(env.blockNumber)
  s.u64(env.timestamp)
  s.u64(env.blockGasLimit)
  s.hex(env.coinbase)
  s.hex(env.prevRandao)
  s.u256(env.baseFee)
  s.u256(env.blobBaseFee)
  s.hex(env.origin)
  s.u256(env.gasPrice)
  s.u32(env.blobHashes.length)
  for (const h of env.blobHashes) s.hex(h)

  s.u8(Math.max(0, CALL_KINDS.indexOf(call.kind)))
  s.u8(0)
  s.u16(0)
  s.hex(call.caller)
  s.hex(call.to)
  s.u256(call.value)
  s.u64(call.gas)
  s.u256(call.salt)
  s.u32(hexByteLength(call.input))
  s.hex(call.input)

  s.u32(accessList.length)
  for (const entry of accessList) {
    s.hex(entry.address)
    s.u32(entry.storageKeys.length)
    for (const key of entry.storageKeys) s.u256(key)
  }

  s.u32(normalized.accounts.length)
  for (const acc of normalized.accounts) {
    s.hex(acc.address)
    s.u8(acc.storageComplete ? ACCOUNT_STORAGE_COMPLETE : 0)
    s.u64(acc.nonce)
    s.u256(acc.balance)
    s.hex(acc.codeHash)
  }

  s.u32(normalized.storage.length)
  for (const slot of normalized.storage) {
    s.hex(slot.address)
    s.u256(slot.slot)
    s.u256(slot.value)
  }

  s.u32(normalized.codes.length)
  for (const code of normalized.codes) {
    s.hex(code.hash)
    s.u32(hexByteLength(code.code))
    s.hex(code.code)
  }

  s.u32(normalized.blockHashes.length)
  for (const bh of normalized.blockHashes) {
    s.u64(bh.number)
    s.hex(bh.hash)
  }

  s.patchU32(8, s.offset)
  return s.finish()
}

/** Decode binary ABI v1 response bytes into a typed CallOutcome or error. @throws {never} */
export function decodeCallResponse(bytes: Uint8Array): DecodeOutcomeResult {
  if (bytes.length < HEADER_BYTES) {
    return { ok: false, kind: "malformed", offset: 0, reason: "truncated header" }
  }
  const c = new WireCursor(bytes)
  if (c.u32() !== RESPONSE_MAGIC) {
    return { ok: false, kind: "malformed", offset: 0, reason: "bad magic" }
  }
  if (c.u16() !== ABI_VERSION) {
    return { ok: false, kind: "malformed", offset: 4, reason: "bad version" }
  }
  const kind = c.u8()
  if (kind > KIND_ERROR) {
    return { ok: false, kind: "malformed", offset: 6, reason: "bad kind" }
  }
  const headerReserved = c.u8()
  const totalLen = c.u32()
  if (totalLen !== bytes.length) {
    return { ok: false, kind: "malformed", offset: 8, reason: "bad length" }
  }
  if (headerReserved !== 0) {
    return { ok: false, kind: "malformed", offset: 7, reason: "bad enum" }
  }
  if (c.u32() !== 0) {
    return { ok: false, kind: "malformed", offset: 12, reason: "bad enum" }
  }

  const readCount = (each: number): number => {
    const count = c.u32()
    return c.ok && c.fits(count, each) ? count : 0
  }

  const readAddresses = (): Array<string> => {
    const n = readCount(20)
    const out: Array<string> = []
    for (let i = 0; i < n && c.ok; i++) out.push(c.hex(20))
    return out
  }

  const readSlotKeys = (): Array<SlotKey> => {
    const n = readCount(SLOT_KEY_BYTES)
    const out: Array<SlotKey> = []
    for (let i = 0; i < n && c.ok; i++) out.push({ address: c.hex(20), slot: c.u256() })
    return out
  }

  if (kind === KIND_ERROR) {
    const code = c.u16()
    const len = c.u32()
    const msgBytes = c.bytes(len)
    if (!c.ok) return { ok: false, kind: "malformed", offset: c.failedAt, reason: "truncated error" }
    if (c.remaining !== 0) return { ok: false, kind: "malformed", offset: c.offset, reason: "trailing bytes" }
    const name = ENGINE_ERRORS[code] ?? "unknown"
    return { ok: false, kind: "rejected", code, name, message: textDecoder.decode(msgBytes) }
  }

  if (kind === KIND_MISSING) {
    const accounts = readAddresses()
    const storageSlots = readSlotKeys()
    const codeCount = readCount(32)
    const codeHashes: Array<string> = []
    for (let i = 0; i < codeCount && c.ok; i++) codeHashes.push(c.hex(32))
    const blockCount = readCount(8)
    const blockHashes: Array<bigint> = []
    for (let i = 0; i < blockCount && c.ok; i++) blockHashes.push(c.u64())
    if (!c.ok) return { ok: false, kind: "malformed", offset: c.failedAt, reason: "truncated missing" }
    if (c.remaining !== 0) return { ok: false, kind: "malformed", offset: c.offset, reason: "trailing bytes" }
    return { ok: true, outcome: { _tag: "Missing", accounts, storageSlots, codeHashes, blockHashes } }
  }

  // KIND_DONE
  const statusIdx = c.u8()
  const status = EXEC_STATUSES[statusIdx]
  if (status === undefined) return { ok: false, kind: "malformed", offset: c.offset - 1, reason: "bad status" }
  const haltIdx = c.u8()
  const haltReason = HALT_REASONS[haltIdx]
  if (haltReason === undefined) return { ok: false, kind: "malformed", offset: c.offset - 1, reason: "bad halt reason" }
  if (c.u16() !== 0) return { ok: false, kind: "malformed", offset: c.offset - 2, reason: "bad reserved" }

  const gasUsed = c.u64()
  const gasRefund = c.u64()
  const created = c.hex(20)
  const outputLen = c.u32()
  const output = c.hex(outputLen)

  const logCount = readCount(25)
  const logs: Array<CallLog> = []
  for (let i = 0; i < logCount && c.ok; i++) {
    const address = c.hex(20)
    const topicCount = c.u8()
    if (topicCount > 4) return { ok: false, kind: "malformed", offset: c.offset - 1, reason: "too many topics" }
    if (!c.fits(topicCount, 32)) break
    const topics: Array<string> = []
    for (let j = 0; j < topicCount; j++) topics.push(c.hex(32))
    const dataLen = c.u32()
    const data = c.hex(dataLen)
    if (c.ok) logs.push({ address, topics, data })
  }

  const accCount = readCount(ACCOUNT_BYTES)
  const accounts: Array<AccountChange> = []
  for (let i = 0; i < accCount && c.ok; i++) {
    const address = c.hex(20)
    const flags = c.u8()
    const nonce = c.u64()
    const balance = c.u256()
    const codeHash = c.hex(32)
    accounts.push({
      address,
      nonce,
      balance,
      codeHash,
      created: (flags & CHANGE_CREATED) !== 0,
      deleted: (flags & CHANGE_DELETED) !== 0,
      codeChanged: (flags & CHANGE_CODE) !== 0,
    })
  }

  const slotCount = readCount(SLOT_BYTES)
  const storage: Array<CallSlot> = []
  for (let i = 0; i < slotCount && c.ok; i++) {
    storage.push({ address: c.hex(20), slot: c.u256(), value: c.u256() })
  }

  const codeCount = readCount(36)
  const codes: Array<CallCode> = []
  for (let i = 0; i < codeCount && c.ok; i++) {
    const hash = c.hex(32)
    const len = c.u32()
    const code = c.hex(len)
    if (c.ok) codes.push({ hash, code })
  }

  const accessedAddresses = readAddresses()
  const accessedSlots = readSlotKeys()

  const tracePresent = c.u8()
  if (tracePresent > 1) return { ok: false, kind: "malformed", offset: c.offset - 1, reason: "bad trace flag" }
  let trace: CallTraceData | undefined
  if (tracePresent === 1 && c.ok) {
    const truncated = c.u8()
    if (truncated > 1) return { ok: false, kind: "malformed", offset: c.offset - 1, reason: "bad truncated flag" }
    if (c.u16() !== 0) return { ok: false, kind: "malformed", offset: c.offset - 2, reason: "bad trace reserved" }
    const stepCount = readCount(TRACE_STEP_FIXED_BYTES + 4)
    const steps: Array<CallTraceStep> = []
    for (let i = 0; i < stepCount && c.ok; i++) {
      const pc = c.u32()
      const op = c.u8()
      const errIdx = c.u8()
      const error = HALT_REASONS[errIdx]
      if (error === undefined) return { ok: false, kind: "malformed", offset: c.offset - 1, reason: "bad step error" }
      const depth = c.u16()
      const gas = c.u64()
      const gasCost = c.u64()
      const refund = c.u64()
      const memSize = c.u32()
      const stackLen = c.u16()
      if (!c.fits(stackLen, 32)) break
      const stack: Array<bigint> = []
      for (let j = 0; j < stackLen; j++) stack.push(c.u256())
      const memLen = c.u32()
      const memory = c.hex(memLen)
      if (c.ok) steps.push({ pc, op, error, depth, gas, gasCost, refund, memSize, stack, memory })
    }
    trace = { truncated: truncated === 1, steps }
  }

  if (!c.ok) return { ok: false, kind: "malformed", offset: c.failedAt, reason: "truncated done" }
  if (c.remaining !== 0) return { ok: false, kind: "malformed", offset: c.offset, reason: "trailing bytes" }

  return {
    ok: true,
    outcome: {
      _tag: "Done",
      status,
      haltReason,
      gasUsed,
      gasRefund,
      output,
      createdAddress: created === ZERO_ADDRESS ? undefined : created,
      logs,
      stateDiff: { accounts, storage, codes },
      accessed: { addresses: accessedAddresses, slots: accessedSlots },
      trace,
    },
  }
}

// ── WebAssembly Call Engine Instance Runner ──────────────────────────────────

interface CallWasmExports {
  readonly memory: WebAssembly.Memory
  readonly zevm_abi_version: () => number
  readonly zevm_features: () => number
  readonly zevm_alloc: (length: number) => number
  readonly zevm_free: (ptr: number, length: number) => void
  readonly zevm_execute: (ptr: number, length: number) => number
  readonly zevm_result_ptr: () => number
  readonly zevm_result_len: () => number
}

export interface CallWasmInstance {
  readonly module: WasmModule
  readonly info: CallEngineInfo
  current: CallWasmExports | undefined
}

export type WasmLoadResult =
  | { readonly ok: true; readonly value: CallWasmInstance }
  | { readonly ok: false; readonly reason: string }

export type WasmCallExecResult =
  | { readonly ok: true; readonly value: Uint8Array }
  | {
    readonly ok: false
    readonly kind: "alloc" | "oom" | "rc" | "bounds" | "trap" | "reinstantiate"
    readonly reason: string
  }

const REQUIRED_EXPORTS = [
  "zevm_abi_version",
  "zevm_features",
  "zevm_alloc",
  "zevm_free",
  "zevm_execute",
  "zevm_result_ptr",
  "zevm_result_len",
] as const

function isCallWasmExports(
  exports: WebAssembly.Exports,
): exports is WebAssembly.Exports & CallWasmExports {
  if (!(exports["memory"] instanceof WebAssembly.Memory)) return false
  for (const name of REQUIRED_EXPORTS) {
    if (typeof exports[name] !== "function") return false
  }
  return true
}

function errMsg(cause: unknown): string {
  try {
    return cause instanceof Error ? cause.message : String(cause)
  } catch {
    return "unknown exception"
  }
}

export function compileCallWasmBytes(bytes: Uint8Array): Promise<WasmModule> {
  return WebAssembly.compile(new Uint8Array(bytes))
}

export function compileCallWasmUrl(url: string): Promise<WasmModule> {
  return WebAssembly.compileStreaming(fetch(url))
}

type CallModuleInitResult =
  | { readonly ok: true; readonly exports: CallWasmExports; readonly info: CallEngineInfo }
  | { readonly ok: false; readonly reason: string }

function instantiateCallModule(module: WasmModule): CallModuleInitResult {
  try {
    const exports = new WebAssembly.Instance(module).exports
    if (!(exports["memory"] instanceof WebAssembly.Memory)) {
      return { ok: false, reason: "missing export memory" }
    }
    for (const name of REQUIRED_EXPORTS) {
      if (typeof exports[name] !== "function") {
        return { ok: false, reason: `missing export ${name}` }
      }
    }
    if (!isCallWasmExports(exports)) {
      return { ok: false, reason: "invalid call wasm exports" }
    }
    const version = exports.zevm_abi_version()
    if (version !== ABI_VERSION) {
      return { ok: false, reason: `abi version ${version}, expected ${ABI_VERSION}` }
    }
    return {
      ok: true,
      exports,
      info: { name: "zevm-call-wasm", abiVersion: ABI_VERSION, features: exports.zevm_features() },
    }
  } catch (cause) {
    return { ok: false, reason: errMsg(cause) }
  }
}

/** @throws {never} */
export function loadCallWasmModule(module: WasmModule): WasmLoadResult {
  try {
    if (WebAssembly.Module.imports(module).length !== 0) {
      return { ok: false, reason: "module has imports" }
    }
    const instantiated = instantiateCallModule(module)
    if (!instantiated.ok) return instantiated
    return {
      ok: true,
      value: { module, info: instantiated.info, current: instantiated.exports },
    }
  } catch (cause) {
    return { ok: false, reason: errMsg(cause) }
  }
}

/** Synchronous from allocation through free; auto-reinstantiates after trap. @throws {never} */
export function executeCallWasm(instance: CallWasmInstance, request: Uint8Array): WasmCallExecResult {
  try {
    if (instance.current === undefined) {
      const fresh = instantiateCallModule(instance.module)
      if (!fresh.ok) return { ok: false, kind: "reinstantiate", reason: `reinstantiate: ${fresh.reason}` }
      instance.current = fresh.exports
    }
    const exports = instance.current
    const length = request.length
    const ptr = exports.zevm_alloc(length) >>> 0
    let result: WasmCallExecResult
    if (ptr === 0 && length !== 0) {
      result = { ok: false, kind: "alloc", reason: "alloc failed" }
    } else {
      new Uint8Array(exports.memory.buffer, ptr, length).set(request)
      const rc = exports.zevm_execute(ptr, length)
      if (rc === 0) {
        const resultPtr = exports.zevm_result_ptr() >>> 0
        const resultLen = exports.zevm_result_len() >>> 0
        const buffer = exports.memory.buffer
        if (resultPtr > buffer.byteLength || resultLen > buffer.byteLength - resultPtr) {
          result = { ok: false, kind: "bounds", reason: "result out of bounds" }
        } else {
          result = { ok: true, value: new Uint8Array(buffer, resultPtr, resultLen).slice() }
        }
      } else {
        result = rc === 1
          ? { ok: false, kind: "oom", reason: "out of memory" }
          : { ok: false, kind: "rc", reason: `execute returned ${rc}` }
      }
    }
    exports.zevm_free(ptr, length)
    return result
  } catch (cause) {
    instance.current = undefined
    return { ok: false, kind: "trap", reason: `trap: ${errMsg(cause)}` }
  }
}
