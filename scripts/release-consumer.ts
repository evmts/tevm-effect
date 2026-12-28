// Compiled as an external project against the packed release. Import only public entry points.
import type { Effect } from "effect"
import {
  getBlockByHash,
  getBlockByNumber,
  getTransactionByHash,
  type Hash32,
  type TransactionObject,
  type Transport,
  type TransportError,
} from "@tevm/effect"

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
type Assert<T extends true> = T
type Transactions<T> = NonNullable<Effect.Success<T>> extends { readonly transactions: infer Items } ? Items : never

declare const hash: Hash32
const byNumber = getBlockByNumber()
const fullByNumber = getBlockByNumber("latest", true)
const byHash = getBlockByHash(hash, false)
const fullByHash = getBlockByHash(hash, true)
const transaction = getTransactionByHash(hash)

type DefaultBlock = Assert<Equal<Transactions<typeof byNumber>, readonly Hash32[]>>
type FullBlock = Assert<Equal<Transactions<typeof fullByNumber>, readonly TransactionObject[]>>
type HashBlock = Assert<Equal<Transactions<typeof byHash>, readonly Hash32[]>>
type FullHashBlock = Assert<Equal<Transactions<typeof fullByHash>, readonly TransactionObject[]>>
type BlockCanBeMissing = Assert<Equal<Extract<Effect.Success<typeof byNumber>, null>, null>>
type LookupResult = Assert<Equal<Effect.Success<typeof transaction>, TransactionObject | null>>
type LookupError = Assert<Equal<Effect.Error<typeof transaction>, TransportError>>
type LookupService = Assert<Equal<Effect.Services<typeof transaction>, Transport>>
