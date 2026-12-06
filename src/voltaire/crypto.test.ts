import { type CryptoFailure, type InvalidPrivateKey, voltaireCrypto } from "@tevm/voltaire/CryptoService"
import { Effect } from "effect"
import { expect, expectTypeOf, it } from "vitest"
import { Crypto, fromCryptoResult } from "./crypto.ts"
import { PostQuantumCrypto, PostQuantumCryptoLive } from "./post-quantum.vibe"

it("preserves Voltaire's operation-specific errors in the Effect failure channel", async () => {
  const address = Effect.flatMap(Crypto, (crypto) => fromCryptoResult(crypto.addressFromPrivateKey("0x00")))
  expectTypeOf<Effect.Error<typeof address>>().toEqualTypeOf<InvalidPrivateKey | CryptoFailure>()
  expect(await Effect.runPromise(Effect.flip(address))).toMatchObject({ _tag: "InvalidPrivateKey" })
})

it("retains the crypto failure and message when a frame hash fails", async () => {
  const cause = { _tag: "CryptoBackendFailure", message: "Frame hashing failed" } as const
  const sender = "0x0000000000000000000000000000000000000001" as const
  const frame = Effect.flatMap(PostQuantumCrypto, (pq) => pq.buildFrameTransaction({
    chainId: 1n,
    nonce: 0n,
    sender,
    maxPriorityFeePerGas: 1n,
    maxFeePerGas: 2n,
    frames: [{ mode: "sender", target: sender, gasLimit: 21000n, data: new Uint8Array() }],
  }))
  const outcome = frame.pipe(
    Effect.provide(PostQuantumCryptoLive),
    Effect.provideService(Crypto, { ...voltaireCrypto, keccak256: () => ({ ok: false, error: cause }) }),
    Effect.flip,
  )
  expect(await Effect.runPromise(outcome)).toMatchObject({ message: cause.message, cause })
})
