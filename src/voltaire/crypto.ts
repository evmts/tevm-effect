import { type CryptoResult, type CryptoService, voltaireCrypto } from "@tevm/voltaire/CryptoService"
import { Context, Effect } from "effect"

/** Supply another implementation with Layer.succeed(Crypto, backend). */
export const Crypto: Context.Reference<CryptoService> = Context.Reference<CryptoService>("@tevm/effect/Crypto", {
  defaultValue: () => voltaireCrypto,
})

export function fromCryptoResult<A, E>(result: CryptoResult<A, E>): Effect.Effect<A, E> {
  return result.ok ? Effect.succeed(result.value) : Effect.fail(result.error)
}

/** For synchronous callbacks inside an Effect.try boundary. */
export function unwrapCryptoResult<A, E>(result: CryptoResult<A, E>): A {
  if (!result.ok) throw result.error
  return result.value
}
