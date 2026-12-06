import type { CryptoService } from "@tevm/voltaire/CryptoService"
import * as VoltaireHex from "@tevm/voltaire/Hex"
import * as VoltaireRlp from "@tevm/voltaire/Rlp"
import type { Address, Hash32, Hex } from "../types.vibe"

export type MlDsaLevel = "44" | "65" | "87"
export type MlKemLevel = "512" | "768" | "1024"
export type LeanSphincsPreset = "128f" | "128s"
export type FrameMode = "default" | "verify" | "sender"

export interface PqKeypair {
  readonly publicKey: Uint8Array
  readonly secretKey: Uint8Array
}

export interface MlKemEncapsulation {
  readonly cipherText: Uint8Array
  readonly sharedSecret: Uint8Array
}

export interface FrameCall {
  readonly mode: FrameMode
  readonly target: Address
  readonly gasLimit: bigint
  readonly data: Uint8Array
}

export interface Eip8288Claim {
  readonly scheme: number
  readonly dataHash: Hash32
  readonly vkHash: Hash32
}

export interface FrameTransactionInput {
  readonly chainId: bigint
  readonly nonceKey?: bigint
  readonly nonce: bigint
  readonly sender: Address
  readonly maxPriorityFeePerGas: bigint
  readonly maxFeePerGas: bigint
  readonly frames: readonly FrameCall[]
  readonly claims?: readonly Eip8288Claim[]
}

export interface BuiltFrameTransaction {
  readonly type: 0x06
  readonly chainId: bigint
  readonly nonceKey: bigint
  readonly nonce: bigint
  readonly sender: Address
  readonly maxPriorityFeePerGas: bigint
  readonly maxFeePerGas: bigint
  readonly frames: readonly FrameCall[]
  readonly claims: readonly Eip8288Claim[]
  readonly serialized: Uint8Array
  readonly signingHash: Hash32
}


function concatBytes(...parts: Uint8Array[]): Uint8Array {
  let total = 0
  for (const p of parts) total += p.length
  const out = new Uint8Array(total)
  let off = 0
  for (const p of parts) {
    out.set(p, off)
    off += p.length
  }
  return out
}

function bigintToMinimalBytes(v: bigint): Uint8Array {
  if (v < 0n) throw new RangeError("Negative bigint cannot be RLP-encoded")
  if (v === 0n) return new Uint8Array(0)
  let hex = v.toString(16)
  if (hex.length % 2 === 1) hex = `0${hex}`
  return VoltaireHex.toBytes(`0x${hex}` as never)
}

export function bytesToHex(bytes: Uint8Array): Hex {
  return VoltaireHex.fromBytes(bytes) as Hex
}

export function hexToBytes(hex: Hex): Uint8Array {
  return VoltaireHex.toBytes(hex as never)
}


const MAX_U64 = (1n << 64n) - 1n
const MAX_U256 = (1n << 256n) - 1n

function assertUnsignedRange(name: string, v: bigint, max: bigint): void {
  if (v < 0n || v > max) throw new RangeError(`${name} out of range: ${v}`)
}

function validateAddressHex(addr: string): Uint8Array {
  if (!/^0x[0-9a-fA-F]{40}$/.test(addr)) {
    throw new RangeError(`Invalid 20-byte Ethereum address: ${addr}`)
  }
  return VoltaireHex.toBytes(addr as never)
}

function modeToCode(mode: FrameMode): number {
  if (mode === "default") return 0
  if (mode === "verify") return 1
  if (mode === "sender") return 2
  throw new RangeError(`Invalid EIP-8141 frame mode: ${String(mode)}`)
}

export function pqParseQuantity(value: Hex | bigint | number | undefined, fallback: bigint): bigint {
  if (value === undefined) return fallback
  if (typeof value === "bigint") return value
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`Invalid quantity: ${value}`)
    return BigInt(value)
  }
  return BigInt(value)
}

function validateAndCloneFrames(frames: readonly FrameCall[]): FrameCall[] {
  if (frames.length === 0 || frames.length > 64) {
    throw new RangeError(`EIP-8141 frame count must be between 1 and 64, got ${frames.length}`)
  }
  return frames.map((f) => {
    modeToCode(f.mode)
    validateAddressHex(f.target)
    assertUnsignedRange("gasLimit", f.gasLimit, MAX_U64)
    return {
      mode: f.mode,
      target: f.target.toLowerCase() as Address,
      gasLimit: f.gasLimit,
      data: new Uint8Array(f.data),
    }
  })
}

function validateAndCloneClaims(claims: readonly Eip8288Claim[] | undefined): Eip8288Claim[] {
  return (claims ?? []).map((c) => {
    if (!Number.isInteger(c.scheme) || c.scheme < 0 || c.scheme > 255) {
      throw new RangeError(`Invalid EIP-8288 scheme id: ${c.scheme}`)
    }
    const dh = hexToBytes(c.dataHash)
    const vh = hexToBytes(c.vkHash)
    if (dh.length !== 32 || vh.length !== 32) {
      throw new RangeError("EIP-8288 dataHash and vkHash must be 32 bytes")
    }
    return { scheme: c.scheme, dataHash: c.dataHash, vkHash: c.vkHash }
  })
}

export function pqBuildFrameTransaction(crypto: CryptoService, input: FrameTransactionInput): BuiltFrameTransaction {
  assertUnsignedRange("chainId", input.chainId, MAX_U64)
  assertUnsignedRange("maxPriorityFeePerGas", input.maxPriorityFeePerGas, MAX_U256)
  assertUnsignedRange("maxFeePerGas", input.maxFeePerGas, MAX_U256)
  validateAddressHex(input.sender)
  const nonceKey = input.nonceKey ?? 0n
  if (nonceKey < 0n || nonceKey >= 1n << 192n) throw new RangeError("nonceKey out of u192 range")
  if (input.nonce < 0n || input.nonce >= 1n << 64n) throw new RangeError("nonce out of u64 range")
  const keyedNonce = (nonceKey << 64n) | input.nonce
  const clonedFrames = validateAndCloneFrames(input.frames)
  const clonedClaims = validateAndCloneClaims(input.claims)

  const senderLower = input.sender.toLowerCase() as Address
  const encode = (maskVerify: boolean): Uint8Array => {
    const rlpBytes = VoltaireRlp.encode([
      bigintToMinimalBytes(input.chainId),
      bigintToMinimalBytes(keyedNonce),
      validateAddressHex(senderLower),
      bigintToMinimalBytes(input.maxPriorityFeePerGas),
      bigintToMinimalBytes(input.maxFeePerGas),
      clonedFrames.map((f) => [
        bigintToMinimalBytes(BigInt(modeToCode(f.mode))),
        validateAddressHex(f.target),
        bigintToMinimalBytes(f.gasLimit),
        maskVerify && f.mode === "verify" ? new Uint8Array(0) : f.data,
      ]),
      clonedClaims.map((c) =>
        concatBytes(new Uint8Array([c.scheme]), hexToBytes(c.dataHash), hexToBytes(c.vkHash)),
      ),
    ] as never)
    return concatBytes(new Uint8Array([0x06]), rlpBytes)
  }

  const digest = crypto.keccak256(encode(true))
  if (!digest.ok) throw digest.error
  return {
    type: 0x06,
    chainId: input.chainId,
    nonceKey,
    nonce: input.nonce,
    sender: senderLower,
    maxPriorityFeePerGas: input.maxPriorityFeePerGas,
    maxFeePerGas: input.maxFeePerGas,
    frames: clonedFrames,
    claims: clonedClaims,
    serialized: encode(false),
    signingHash: bytesToHex(digest.value) as Hash32,
  }
}

/** Build and locally sign an EIP-8141 Type 0x06 Frame Transaction from a standard TransactionRequest. */
export function pqSignFrameTransactionRequest(
  crypto: CryptoService,
  sender: Address,
  target: Address,
  chainId: bigint,
  nonce: bigint,
  maxPriorityFeePerGas: bigint,
  maxFeePerGas: bigint,
  execGasLimit: bigint,
  calldata: Uint8Array,
  verifyGasLimit: bigint,
  signDigest: (signingHash: Uint8Array) => Uint8Array,
): Hex {
  const unsigned = pqBuildFrameTransaction(crypto, {
    chainId,
    nonceKey: 0n,
    nonce,
    sender,
    maxPriorityFeePerGas,
    maxFeePerGas,
    frames: [
      { mode: "verify", target: sender, gasLimit: verifyGasLimit, data: new Uint8Array(0) },
      { mode: "sender", target, gasLimit: execGasLimit, data: calldata },
    ],
  })
  const signature = signDigest(hexToBytes(unsigned.signingHash))
  const signed = pqBuildFrameTransaction(crypto, {
    chainId,
    nonceKey: 0n,
    nonce,
    sender,
    maxPriorityFeePerGas,
    maxFeePerGas,
    frames: [
      { mode: "verify", target: sender, gasLimit: verifyGasLimit, data: signature },
      { mode: "sender", target, gasLimit: execGasLimit, data: calldata },
    ],
  })
  return bytesToHex(signed.serialized)
}
