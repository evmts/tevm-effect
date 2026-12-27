import { describe, expect, it } from "vitest"
import { admit, pendingNonce, queuedCount, settle } from "./transaction-pool.vibe"

const tx = (nonce: bigint, value = 1n, from = "a", to = "b") => ({ nonce, value, from, to })
const account = (balance = 10n) => ({ nonce: 0n, balance })

function ledger() {
  const accounts: Record<string, ReturnType<typeof account>> = { a: account(), b: account(0n), c: account(0n) }
  const apply = (pool: readonly ReturnType<typeof tx>[]) =>
    settle(pool, key => accounts[key], item => item.to)
  return { accounts, apply }
}

describe("transaction admission", () => {
  it("rejects negative value even for an otherwise available nonce", () => {
    expect(admit([], "a", account(), -1n, 0n)).toMatchObject({ ok: false, code: -32602 })
  })

  it("detects an explicitly reused queued nonce before checking remaining funds", () => {
    const result = admit([tx(5n, 10n)], "a", account(), 1n, 5n)
    expect(result).toMatchObject({ ok: false, message: "Nonce already used" })
  })

  it("accepts an explicit future nonce without filling the gap automatically", () => {
    expect(admit([], "a", account(), 1n, 5n)).toEqual({ ok: true, nonce: 5n })
  })

  it("does not reserve a different sender's pending transfers against the new payment", () => {
    expect(admit([tx(0n, 10n, "b")], "a", account(), 10n, undefined)).toEqual({ ok: true, nonce: 0n })
  })

  it("sums both executable and queued reservations for the same sender", () => {
    const pool = [tx(0n, 3n), tx(4n, 4n, "A")]
    expect(admit(pool, "a", account(), 4n, undefined)).toMatchObject({
      ok: false, message: "Insufficient funds for transfer",
    })
  })

  it("selects consecutive nonces above JavaScript integer precision", () => {
    const base = 1n << 80n
    expect(pendingNonce([tx(base + 1n), tx(base)], "a", base)).toBe(base + 2n)
  })

  it("reads the current base once for each distinct sender regardless of casing", () => {
    const addresses: string[] = []
    const count = queuedCount([tx(0n), tx(1n, 0n, "A"), tx(1n, 1n, "B")], key => {
      addresses.push(key)
      return 0n
    })
    expect(count).toBe(1)
    expect(addresses.sort()).toEqual(["a", "b"])
  })
})

describe("settlement after pool admission", () => {
  it("makes received value available to a later sender in the same pass", () => {
    const { apply, accounts } = ledger()
    const pool = [tx(0n, 7n), tx(0n, 6n, "b", "c")]
    expect(apply(pool)).toEqual({ included: pool, queued: [] })
    expect(accounts).toEqual({
      a: { nonce: 1n, balance: 3n }, b: { nonce: 1n, balance: 1n }, c: { nonce: 0n, balance: 6n },
    })
  })

  it("drops an unfunded predecessor but retains its blocked successor", () => {
    const { apply, accounts } = ledger()
    const successor = tx(1n)
    expect(apply([tx(0n, 11n), successor])).toEqual({ included: [], queued: [successor] })
    expect(accounts.a).toEqual(account())
  })

  it("counts a zero-value transfer as a nonce-consuming operation on an empty account", () => {
    const { apply, accounts } = ledger()
    const payment = tx(0n, 0n, "b", "c")
    expect(apply([payment]).included).toEqual([payment])
    expect(accounts.b).toEqual({ nonce: 1n, balance: 0n })
    expect(accounts.c).toEqual(account(0n))
  })

  it("includes at most one payment when duplicate candidates reach settlement", () => {
    const { apply, accounts } = ledger()
    const first = tx(0n, 3n)
    expect(apply([first, tx(0n, 2n, "a", "c")])).toEqual({ included: [first], queued: [] })
    expect(accounts.b.balance).toBe(3n)
    expect(accounts.c.balance).toBe(0n)
  })

  it("keeps arrival order when every sender is blocked", () => {
    const { apply } = ledger()
    const pending = Object.freeze([tx(5n), tx(2n, 0n, "b"), tx(3n)])
    expect(apply(pending)).toEqual({ included: [], queued: pending })
  })

  it("can re-submit a deferred transaction in the next block after its predecessor arrives", () => {
    const { apply, accounts } = ledger()
    const delayed = tx(1n, 4n)
    const first = apply([delayed])
    const next = tx(0n, 6n)
    expect(apply([next, ...first.queued])).toEqual({ included: [next, delayed], queued: [] })
    expect(accounts.a).toEqual({ balance: 0n, nonce: 2n })
    expect(accounts.b.balance).toBe(10n)
  })

  it("resolves recipients only for executable transfers", () => {
    const sender = account()
    const recipient = account(0n)
    const resolved: string[] = []
    settle([tx(2n), tx(0n, 11n), tx(0n, 1n, "a", "c")], key => key === "a" ? sender : recipient, item => {
      resolved.push(item.to)
      return item.to
    })
    expect(resolved).toEqual(["c"])
  })
})
