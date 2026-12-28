import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"

test("source pack includes a usable ZEVM module and declarations", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "tevm-effect-assets-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  for (const item of ["package.json", "src", "skills", "wasm"]) {
    cpSync(new URL(`../${item}`, import.meta.url), join(dir, item), { recursive: true })
  }
  const check = () => spawnSync(process.execPath, [
    fileURLToPath(new URL("./check-package-exports.mjs", import.meta.url)), "--source-only", dir,
  ], { encoding: "utf8" })

  const valid = check()
  assert.equal(valid.status, 0, valid.stderr)
  const asset = join(dir, "wasm/zevm-call.wasm")
  writeFileSync(asset, "truncated")
  const broken = check()
  assert.notEqual(broken.status, 0)
  assert.match(broken.stderr, /invalid WebAssembly.*zevm-call\.wasm/)
  cpSync(new URL("../wasm/zevm-call.wasm", import.meta.url), asset)
  writeFileSync(`${asset}.d.ts`, "")
  const empty = check()
  assert.notEqual(empty.status, 0)
  assert.match(empty.stderr, /empty .*zevm-call\.wasm\.d\.ts/)
})
