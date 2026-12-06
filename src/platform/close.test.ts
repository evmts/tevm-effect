import { expect, it } from "vitest"
import { closeOnce } from "./close.ts"

it("claims native handles before reentrant close and scope cleanup", () => {
  let calls = 0
  const handle = {
    close() {
      calls++
      closeOnce(handle)
    },
  }
  closeOnce(handle)
  closeOnce(handle)
  expect(calls).toBe(1)
})
