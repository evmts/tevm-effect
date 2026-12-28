import { describe, expect, it } from "vitest"
import { buildCallFrameTree, type CallTraceStep } from "./index.vibe"

function step(depth: number, op: number, stack: readonly bigint[]): CallTraceStep {
  return {
    pc: 0,
    depth,
    op,
    stack,
    memory: "0x60",
    memSize: 32,
    gas: 10000n,
    gasCost: 0n,
    refund: 0n,
    error: "none",
  }
}

function trace(steps: readonly CallTraceStep[]) {
  return buildCallFrameTree({
    from: "0x" + "11".repeat(20),
    to: "0x" + "22".repeat(20),
    value: 0n,
    gasLimit: 100000n,
    gasUsed: 50000n,
    data: new Uint8Array(),
    output: new Uint8Array(),
    status: "success",
    createdAddress: undefined,
    haltReason: undefined,
    steps,
  }, { withLog: true })
}

describe("entered call results", () => {
  for (const [name, opcode, args] of [
    ["CREATE", 0xf0, [1n, 0n, 0n]],
    ["CREATE2", 0xf5, [42n, 1n, 0n, 0n]],
  ] as const) {
    const create = step(1, opcode, args)
    const log = step(2, 0xa0, [1n, 0n])
    const returned = step(2, 0xf3, [1n, 0n])

    it("drops " + name + " logs and descendant logs when code deposit fails after RETURN", () => {
      const parent = trace([
        create,
        log,
        step(2, 0xf1, [0n, 0n, 0n, 0n, 0n, 55n, 10000n]),
        step(3, 0xa0, [1n, 0n]),
        step(3, 0x00, []),
        step(2, 0x50, [1n]),
        returned,
        step(1, 0x50, [0n]),
        step(1, 0xa0, [1n, 0n]),
      ])
      const child = parent.calls[0]!
      expect(child.error).toBe("call failed")
      expect(child.to).toBeUndefined()
      expect(child.output).toHaveLength(0)
      expect(child.logs).toEqual([])
      expect(child.calls[0]?.logs).toEqual([])
      expect(parent.error).toBeUndefined()
      expect(parent.logs).toHaveLength(1)
    })

    it("keeps " + name + " logs on success and an explicit revert on failure", () => {
      const success = trace([create, log, returned, step(1, 0x00, [1n])]).calls[0]!
      expect(success.error).toBeUndefined()
      expect(success.output).toEqual(new Uint8Array([0x60]))
      expect(success.logs[0]?.address).toBe("0x" + "1".padStart(40, "0"))
      expect(trace([create, returned]).calls[0]?.error).toBeUndefined()
      expect(trace([create, returned, step(1, 0x00, [])]).calls[0]?.error).toBeUndefined()
      const revert = trace([create, log, step(2, 0xfd, [1n, 0n]), step(1, 0x00, [0n])]).calls[0]!
      expect(revert.error).toBe("execution reverted")
      expect(revert.output).toEqual(new Uint8Array([0x60]))
      expect(revert.logs).toEqual([])
    })
  }
})
