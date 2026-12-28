import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import {
  formatBlockSelector,
  formatStateOverrideSet,
  formatTransactionRequest,
  parseJson,
  stringifyJson,
  toQuantityHex,
  utf8ToHex,
} from "./hex.vibe"

describe("transaction wire format", () => {
  it("distinguishes an explicit contract creation target from an omitted target", () => {
    expect(formatTransactionRequest({ to: null, data: "0x6000" })).toStrictEqual({ to: null, data: "0x6000" })
    expect(formatTransactionRequest({ data: "0x6000" })).toStrictEqual({ data: "0x6000" })
  })

  it("retains zero nonce, value and legacy transaction type", () => {
    expect(formatTransactionRequest({ nonce: 0, value: 0n, type: 0 })).toStrictEqual({
      nonce: "0x0", value: "0x0", type: "0x0",
    })
  })

  it("formats both EIP-1559 fee caps independently without adding a legacy gas price", () => {
    expect(formatTransactionRequest({ maxFeePerGas: 256n, maxPriorityFeePerGas: 15 })).toStrictEqual({
      maxFeePerGas: "0x100", maxPriorityFeePerGas: "0xf",
    })
  })

  it("keeps blob order while converting its separate fee cap", () => {
    const blobVersionedHashes = ["0x02", "0x01"] as const
    expect(formatTransactionRequest({ blobVersionedHashes, maxFeePerBlobGas: 32n })).toStrictEqual({
      blobVersionedHashes, maxFeePerBlobGas: "0x20",
    })
  })

  it("retains access-list storage keys as bytes with leading zeroes", () => {
    const accessList = [{ address: "0x01", storageKeys: ["0x0002", "0x0001"] }] as const
    expect(formatTransactionRequest({ accessList })).toEqual({ accessList })
  })

  it("preserves distinct input and data byte fields without treating either as a quantity", () => {
    const tx = { input: "0x00ab", data: "0x" } as const
    expect(formatTransactionRequest(tx)).toStrictEqual(tx)
  })

  it("serializes legacy gas fields and chain ID without narrowing through Number", () => {
    const tx = Object.freeze({ gas: 21000, gasPrice: (1n << 64n) + 1n, chainId: "0x89" as const })
    expect(formatTransactionRequest(tx)).toStrictEqual({
      gas: "0x5208", gasPrice: "0x10000000000000001", chainId: "0x89",
    })
  })

  it("omits action-only metadata from the transaction payload", () => {
    const action = { from: "0xab", to: "0xcd", blockTag: "safe", stateOverride: {}, trace: true } as const
    expect(formatTransactionRequest(action)).toStrictEqual({ from: "0xab", to: "0xcd" })
  })
})

describe("state and selector encoding", () => {
  it("does not leak fields between account overrides", () => {
    const state = { "0x01": { balance: 1n }, "0x02": { nonce: 0 }, "0x03": {} } as const
    expect(formatStateOverrideSet(state)).toStrictEqual({
      "0x01": { balance: "0x1" }, "0x02": { nonce: "0x0" }, "0x03": {},
    })
    expect(state["0x01"].balance).toBe(1n)
  })

  it("preserves explicit code and storage clears alongside a zero balance", () => {
    const storage = { "0x01": "0x0000" } as const
    expect(formatStateOverrideSet({ "0xab": { code: "0x", storage, balance: 0n } })).toStrictEqual({
      "0xab": { code: "0x", storage, balance: "0x0" },
    })
  })

  it("distinguishes the default head from a numeric genesis selection", () => {
    expect(formatBlockSelector()).toBe("latest")
    expect(formatBlockSelector(0)).toBe("0x0")
  })

  it("keeps finality tags and already encoded selector strings unchanged", () => {
    expect(formatBlockSelector("finalized")).toBe("finalized")
    expect(formatBlockSelector("0x0F")).toBe("0x0F")
  })

  it("clamps negative quantities instead of emitting invalid signed hex", () => {
    expect(toQuantityHex(-2n)).toBe("0x0")
    expect(toQuantityHex(-3)).toBe("0x0")
  })

  it("encodes embedded zero and multi-byte characters in wire byte order", () => {
    expect(utf8ToHex("A\u0000é🌐")).toBe("0x4100c3a9f09f8c90")
  })
})

describe("JSON codec failures", () => {
  it("retains the original malformed input for diagnosis", async () => {
    const raw = "  {invalid\n"
    const failure = await Effect.runPromise(Effect.flip(parseJson(raw)))
    expect(failure).toMatchObject({ _tag: "JsonRpcParseError", raw })
  })

  it("distinguishes a valid JSON null document from a parse failure", async () => {
    expect(await Effect.runPromise(parseJson(" null\n"))).toBeNull()
  })

  it("turns a circular object into a typed stringify failure with its cause", async () => {
    const cycle: Record<string, unknown> = {}
    cycle.self = cycle
    const failure = await Effect.runPromise(Effect.flip(stringifyJson(cycle)))
    expect(failure).toMatchObject({ _tag: "CodecError", operation: "stringifyJson" })
    expect(failure.cause).toBeInstanceOf(TypeError)
  })

  it("preserves a non-Error thrown by a custom JSON representation", async () => {
    const input = {
      toJSON() {
        throw "serialization failed"
      },
    }
    const failure = await Effect.runPromise(Effect.flip(stringifyJson(input)))
    expect(failure.cause).toBe("serialization failed")
    expect(failure.message).toBe("Failed to stringify JSON")
  })
})
