import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { selectFunction } from "./abi-function.vibe"

const scalar = { type: "function", name: "lookup", inputs: [{ type: "uint256" }] }
const pair = { type: "function", name: "lookup", inputs: [{ type: "address" }, { type: "uint256" }] }
const address = { type: "function", name: "lookup", inputs: [{ type: "address" }] }
const tuple = {
  type: "function",
  name: "submit",
  inputs: [{
    type: "tuple[]",
    components: [{ type: "address" }, { type: "uint256" }],
  }],
}

describe("ABI function lookup", () => {
  it("ignores non-callable ABI entries sharing the requested name", async () => {
    const abi = [{ type: "error", name: "lookup" }, scalar, { type: "event", name: "lookup" }]
    expect(await Effect.runPromise(selectFunction(abi, "lookup", "encode"))).toBe(scalar)
  })

  it("does not treat an unnamed function as a wildcard", async () => {
    const abi = [{ type: "function", inputs: [] }]
    const error = await Effect.runPromise(Effect.flip(selectFunction(abi, "missing", "decode")))
    expect(error).toMatchObject({ _tag: "CodecError", operation: "decode" })
    expect(error.message).toContain('Function "missing" not found')
  })

  it("selects a unique overload by argument count", async () => {
    const selected = await Effect.runPromise(selectFunction([scalar, pair], "lookup", "encode", 2))
    expect(selected).toBe(pair)
  })

  it("treats omitted inputs as zero arguments even among overloads", async () => {
    const zero = { type: "function", name: "lookup" }
    expect(await Effect.runPromise(selectFunction([scalar, zero], "lookup", "encode", 0))).toBe(zero)
  })

  it("does not infer a same-arity overload from its declaration order", async () => {
    const selection = selectFunction([scalar, address], "lookup", "encode", 1)
    const failure = await Effect.runPromise(Effect.flip(selection))
    expect(failure.message).toContain("Specify a full ABI signature")
  })

  it("requires disambiguation across arities when decoding without a known argument count", async () => {
    const selection = selectFunction([scalar, pair], "lookup", "decode")
    const failure = await Effect.runPromise(Effect.flip(selection))
    expect(failure.message).toContain('Ambiguous function "lookup"')
  })

  it("resolves same-arity signatures while retaining full output metadata", async () => {
    const match = { ...address, outputs: [{ type: "bool" }] }
    const selection = selectFunction([match, scalar], "lookup(address)", "decode")
    expect(await Effect.runPromise(selection)).toBe(match)
  })

  it("checks argument count even when a full signature was supplied", async () => {
    const selection = selectFunction([scalar], "lookup(uint256)", "encode", 0)
    const failure = await Effect.runPromise(Effect.flip(selection))
    expect(failure.message).toContain("not found in ABI with 0 arguments")
  })

  it("rejects duplicated explicit signatures rather than discarding a declaration", async () => {
    const selection = selectFunction([scalar, { ...scalar }], "lookup(uint256)", "decode")
    expect((await Effect.runPromise(Effect.flip(selection))).message).toContain("Ambiguous")
  })

  it("expands tuple components while retaining the dynamic array suffix", async () => {
    const selection = selectFunction([tuple], "submit((address,uint256)[])", "encode", 1)
    expect(await Effect.runPromise(selection)).toBe(tuple)
  })

  it("recursively expands nested tuple arrays and preserves fixed outer dimensions", async () => {
    const outer = {
      type: "function",
      name: "batch",
      inputs: [{ type: "tuple[2][]", components: [{ type: "bool" }, ...tuple.inputs] }],
    }
    const signature = "batch((bool,(address,uint256)[])[2][])"
    expect(await Effect.runPromise(selectFunction([outer], signature, "encode", 1))).toBe(outer)
  })

  it("requires canonical parameter types rather than matching an alias with a different signature", async () => {
    const selection = selectFunction([scalar], "lookup(uint)", "encode")
    const error = await Effect.runPromise(Effect.flip(selection))
    expect(error.message).toContain('Function "lookup(uint)" not found')
  })
})
