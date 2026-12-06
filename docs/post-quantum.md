# Post-Quantum Cryptography & EIP-8141 in `@tevm/effect`

`@tevm/effect/voltaire` exposes post-quantum cryptography and Hegotá (`EIP-8141`) Frame Transactions as Effect services and `Signer` Layers (using `@noble/post-quantum` for NIST FIPS-204/203 and `@tevm/voltaire` for Keccak-256 `LeanSphincs` V2 and RLP encoding). See [`README.md`](../README.md) for installation and full Tevm stack context.

## Services & Layers

- **`PostQuantumCrypto` / `PostQuantumCryptoLive`**: Effect service providing:
  - FIPS-204 `ML-DSA` (`"44"`, `"65"`, `"87"`): `mlDsaKeygen`, `mlDsaSign`, `mlDsaVerify`, `mlDsaDeriveAddress` (optional domain-separation `context` supported).
  - FIPS-203 `ML-KEM` (`"512"`, `"768"`, `"1024"`): `mlKemKeygen`, `mlKemEncapsulate`, `mlKemDecapsulate`.
  - Keccak-256 `LeanSphincs` V2 128-bit (`"128f"`, `"128s"`): `leanSphincsKeygen`, `leanSphincsSign`, `leanSphincsVerify`, `leanSphincsDeriveAddress`.
  - `buildFrameTransaction`: constructs EIP-8141 Type `0x06` Frame Transactions with EIP-8250 keyed nonces (`nonceKey << 64n | nonce`), verify-frame-masked `signingHash`, and EIP-8288 claims.
  - All `PostQuantumCrypto` methods fail with typed `CodecError` on invalid keys, seeds, or frame inputs.
- **`SignerMlDsa(level, secretKey)`**: Local FIPS-204 `Signer` Layer deriving a Keccak-256 address from the ML-DSA public key (failing with `InvalidConfigError` at layer construction on invalid keys), domain-separating `signMessage` via EIP-191, and locally signing Type `0x06` Frame Transactions (`signMessage`, `signTransaction`, and `sendTransaction` fail with `TransportError` on signing or RPC errors).
- **`SignerLeanSphincs(seed, preset)`**: Local Keccak-256 `LeanSphincs` `Signer` Layer (48-byte seed, default preset `"128f"`; fails with `InvalidConfigError` on invalid seeds) with EIP-191 message signing and local EIP-8141 Type `0x06` Frame Transaction signing (`TransportError` on signing or RPC errors).

## Example

```ts
import { Effect, Layer } from "effect"
import { AnvilCommon, Signer, TevmCoreLive } from "@tevm/effect"
import { ZevmBackendMemory } from "@tevm/effect/testing"
import {
  PostQuantumCrypto,
  PostQuantumCryptoLive,
  SignerLeanSphincs,
  SignerMlDsa,
} from "@tevm/effect/voltaire"

const coreLayer = Layer.provideMerge(TevmCoreLive, Layer.merge(AnvilCommon, ZevmBackendMemory))

const program = Effect.gen(function* () {
  const pq = yield* PostQuantumCrypto
  const kp = yield* pq.mlDsaKeygen("44")
  const msg = new TextEncoder().encode("hegota")
  const sig = yield* pq.mlDsaSign("44", msg, kp.secretKey)
  const valid = yield* pq.mlDsaVerify("44", sig, msg, kp.publicKey)

  // Use ML-DSA or LeanSphincs directly as a standard @tevm/effect Signer Layer
  const signedFrameTx = yield* Effect.gen(function* () {
    const signer = yield* Signer
    return yield* signer.signTransaction({
      to: "0x0000000000000000000000000000000000002222",
      chainId: 1n,
      nonce: 0n,
      gas: 100_000n,
      maxFeePerGas: 10n,
      maxPriorityFeePerGas: 1n,
    })
  }).pipe(Effect.provide(Layer.provide(SignerMlDsa("44", kp.secretKey), coreLayer)))

  const sphincsSigner = Layer.provide(SignerLeanSphincs(new Uint8Array(48).fill(0x2a), "128f"), coreLayer)
  const sphincsSig = yield* Effect.gen(function* () {
    const signer = yield* Signer
    return yield* signer.signMessage("0xcafebabe")
  }).pipe(Effect.provide(sphincsSigner))

  return { valid, signedFrameTx, sphincsSig }
}).pipe(
  Effect.catchTag("CodecError", (err) =>
    Effect.logError(`Post-quantum codec error (${err.operation}): ${err.message}`),
  ),
  Effect.provide(PostQuantumCryptoLive),
)
```
