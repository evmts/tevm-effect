// Post-quantum cryptographic helpers for @tevm/effect/voltaire.
// Isolated in a .ts boundary module so VibeLang files track every potential throw
// cleanly through Effect.try.

import { ml_dsa44, ml_dsa65, ml_dsa87 } from "@noble/post-quantum/ml-dsa.js"
import { ml_kem512, ml_kem768, ml_kem1024 } from "@noble/post-quantum/ml-kem.js"
import * as VoltaireHex from "@tevm/voltaire/Hex"
import * as VoltaireKeccak from "@tevm/voltaire/Keccak256"
import * as VoltaireRlp from "@tevm/voltaire/Rlp"
import { LeanSphincs as CanonicalLeanSphincs } from "./lean-sphincs.ts"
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

function keccakBytes(data: Uint8Array): Uint8Array {
  return VoltaireKeccak.hash(data)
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

function deriveAddress(publicKey: Uint8Array): Address {
  const digest = keccakBytes(publicKey)
  return bytesToHex(digest.subarray(12, 32)) as Address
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

function getMlDsaImpl(level: MlDsaLevel) {
  if (level === "44") return { impl: ml_dsa44, pk: 1312, sk: 2560, sig: 2420 }
  if (level === "65") return { impl: ml_dsa65, pk: 1952, sk: 4032, sig: 3309 }
  if (level === "87") return { impl: ml_dsa87, pk: 2592, sk: 4896, sig: 4627 }
  throw new RangeError(`Unsupported ML-DSA security level: ${String(level)}`)
}

function getMlKemImpl(level: MlKemLevel) {
  if (level === "512") return { impl: ml_kem512, pk: 800, sk: 1632, ct: 768 }
  if (level === "768") return { impl: ml_kem768, pk: 1184, sk: 2400, ct: 1088 }
  if (level === "1024") return { impl: ml_kem1024, pk: 1568, sk: 3168, ct: 1568 }
  throw new RangeError(`Unsupported ML-KEM security level: ${String(level)}`)
}

/** EIP-191 personal message digest preventing cross-protocol collision with 32-byte tx hashes. */
export function pqEip191MessageHash(message: Uint8Array): Uint8Array {
  const prefix = new TextEncoder().encode(`\x19Ethereum Signed Message:\n${message.length}`)
  return keccakBytes(concatBytes(prefix, message))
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

export function pqMlDsaKeygen(level: MlDsaLevel, seed?: Uint8Array): PqKeypair {
  if (seed !== undefined && seed.length !== 32) {
    throw new RangeError(`ML-DSA seed must be 32 bytes, got ${seed.length}`)
  }
  const { impl } = getMlDsaImpl(level)
  const kp = impl.keygen(seed)
  return { publicKey: kp.publicKey, secretKey: kp.secretKey }
}

export function pqMlDsaGetPublicKey(level: MlDsaLevel, secretKey: Uint8Array): Uint8Array {
  const { impl, sk } = getMlDsaImpl(level)
  if (secretKey.length !== sk) {
    throw new RangeError(`Expected ${sk}-byte ML-DSA-${level} secret key, got ${secretKey.length}`)
  }
  return impl.getPublicKey(secretKey)
}

export function pqMlDsaSign(
  level: MlDsaLevel,
  message: Uint8Array,
  secretKey: Uint8Array,
  context?: Uint8Array,
): Uint8Array {
  const { impl, sk } = getMlDsaImpl(level)
  if (secretKey.length !== sk) {
    throw new RangeError(`Expected ${sk}-byte ML-DSA-${level} secret key, got ${secretKey.length}`)
  }
  return context ? impl.sign(message, secretKey, { context }) : impl.sign(message, secretKey)
}

export function pqMlDsaVerify(
  level: MlDsaLevel,
  signature: Uint8Array,
  message: Uint8Array,
  publicKey: Uint8Array,
  context?: Uint8Array,
): boolean {
  const { impl, pk, sig } = getMlDsaImpl(level)
  if (signature.length !== sig || publicKey.length !== pk) return false
  return context
    ? impl.verify(signature, message, publicKey, { context })
    : impl.verify(signature, message, publicKey)
}

export function pqMlDsaDeriveAddress(level: MlDsaLevel, publicKey: Uint8Array): Address {
  const { pk } = getMlDsaImpl(level)
  if (publicKey.length !== pk) {
    throw new RangeError(`Expected ${pk}-byte ML-DSA-${level} public key, got ${publicKey.length}`)
  }
  return deriveAddress(publicKey)
}

export function pqMlKemKeygen(level: MlKemLevel, seed?: Uint8Array): PqKeypair {
  if (seed !== undefined && seed.length !== 64) {
    throw new RangeError(`ML-KEM seed must be 64 bytes, got ${seed.length}`)
  }
  const { impl } = getMlKemImpl(level)
  const kp = impl.keygen(seed)
  return { publicKey: kp.publicKey, secretKey: kp.secretKey }
}

export function pqMlKemEncapsulate(
  level: MlKemLevel,
  publicKey: Uint8Array,
  seed?: Uint8Array,
): MlKemEncapsulation {
  const { impl, pk } = getMlKemImpl(level)
  if (publicKey.length !== pk) {
    throw new RangeError(`Expected ${pk}-byte ML-KEM-${level} public key, got ${publicKey.length}`)
  }
  const res = impl.encapsulate(publicKey, seed)
  return { cipherText: res.cipherText, sharedSecret: res.sharedSecret }
}

export function pqMlKemDecapsulate(
  level: MlKemLevel,
  cipherText: Uint8Array,
  secretKey: Uint8Array,
): Uint8Array {
  const { impl, sk, ct } = getMlKemImpl(level)
  if (cipherText.length !== ct || secretKey.length !== sk) {
    throw new RangeError(`Invalid ML-KEM-${level} ciphertext or secret key length`)
  }
  return impl.decapsulate(cipherText, secretKey)
}

// ── Keccak-256 LeanSphincs (byte-identical to Voltaire & Guillotine) ─────────

export function pqLeanSphincsKeygen(seed: Uint8Array, preset: LeanSphincsPreset = "128f"): PqKeypair {
  return CanonicalLeanSphincs.keygen(seed, preset)
}

export function pqLeanSphincsSign(
  message: Uint8Array,
  secretKey: Uint8Array,
  preset: LeanSphincsPreset = "128f",
): Uint8Array {
  return CanonicalLeanSphincs.sign(message, secretKey, preset)
}

export function pqLeanSphincsVerify(
  signature: Uint8Array,
  message: Uint8Array,
  publicKey: Uint8Array,
  preset: LeanSphincsPreset = "128f",
): boolean {
  return CanonicalLeanSphincs.verify(signature, message, publicKey, preset)
}

export function pqLeanSphincsDeriveAddress(publicKey: Uint8Array): Address {
  return CanonicalLeanSphincs.deriveAddress(publicKey) as Address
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

export function pqBuildFrameTransaction(input: FrameTransactionInput): BuiltFrameTransaction {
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
    signingHash: bytesToHex(keccakBytes(encode(true))) as Hash32,
  }
}

/** Build and locally sign an EIP-8141 Type 0x06 Frame Transaction from a standard TransactionRequest. */
export function pqSignFrameTransactionRequest(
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
  const unsigned = pqBuildFrameTransaction({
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
  const signed = pqBuildFrameTransaction({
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
