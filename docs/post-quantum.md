# Post-Quantum Cryptography & EIP-8141 in `@tevm/effect`

`@tevm/effect` exposes post-quantum cryptography and Hegotá (`EIP-8141`) Frame Transactions as first-class Effect services and `Signer` Layers (using `@noble/post-quantum` for NIST FIPS-204/203 and `@tevm/voltaire` for Keccak-256 `LeanSphincs` V2 and RLP encoding):

## Services & Layers

- **`PostQuantumCrypto` / `PostQuantumCryptoLive`**: Effect service providing FIPS-204 `ML-DSA` (`44`, `65`, `87`), FIPS-203 `ML-KEM` (`512`, `768`, `1024`), Keccak-256 `LeanSphincs` V2 128-bit (`128f`, `128s`), and `buildFrameTransaction` (`EIP-8141` Type `0x06` + `EIP-8250` keyed nonces + `EIP-8288` claims).
- **`SignerMlDsa(level, secretKey)`**: Local FIPS-204 `Signer` Layer deriving a Keccak-256 address from the ML-DSA public key, domain-separating `signMessage` via EIP-191, and locally signing Type `0x06` Frame Transactions.
- **`SignerLeanSphincs(seed, preset)`**: Local Keccak-256 `LeanSphincs` `Signer` Layer with EIP-191 message signing and local EIP-8141 Type `0x06` Frame Transaction signing.

## Example

```ts
import { Effect } from "effect"
import {
  PostQuantumCrypto,
  PostQuantumCryptoLive,
  SignerLeanSphincs,
  SignerMlDsa,
} from "@tevm/effect/voltaire"
import { Signer } from "@tevm/effect"

const program = Effect.gen(function* () {
  const pq = yield* PostQuantumCrypto
  const kp = yield* pq.mlDsaKeygen("44")
  const sig = yield* pq.mlDsaSign("44", new TextEncoder().encode("hegota"), kp.secretKey)
  const valid = yield* pq.mlDsaVerify("44", sig, new TextEncoder().encode("hegota"), kp.publicKey)
  return valid
}).pipe(Effect.provide(PostQuantumCryptoLive))
```
