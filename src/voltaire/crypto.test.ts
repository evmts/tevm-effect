import type { CryptoFailure, InvalidPrivateKey } from "@tevm/voltaire/CryptoService"
import { Effect } from "effect"
import { expect, expectTypeOf, it } from "vitest"
import { Crypto, fromCryptoResult } from "./crypto.ts"

it("preserves Voltaire's operation-specific errors in the Effect failure channel", async () => {
  const address = Effect.flatMap(Crypto, (crypto) => fromCryptoResult(crypto.addressFromPrivateKey("0x00")))
  expectTypeOf<Effect.Error<typeof address>>().toEqualTypeOf<InvalidPrivateKey | CryptoFailure>()
  expect(await Effect.runPromise(Effect.flip(address))).toMatchObject({ _tag: "InvalidPrivateKey" })
})
