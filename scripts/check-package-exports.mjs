import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const args = process.argv.slice(2)
const sourceOnly = args.includes("--source-only")
const packageDir = args.find((arg) => arg !== "--source-only") ?? "."
const manifest = JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8"))
const version = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([\w.-]+))?(?:\+([\w.-]+))?$/
assert.match(manifest.version, version, "package.json must declare a semantic version")
const cache = mkdtempSync(join(tmpdir(), "tevm-effect-pack-"))

try {
  const report = JSON.parse(execFileSync(
    "npm",
    ["pack", "--dry-run", "--offline", "--ignore-scripts", "--json", "--cache", cache],
    { cwd: packageDir, encoding: "utf8" },
  ))
  const [pack] = Object.values(report)
  assert.equal(Object.keys(report).length, 1, "npm pack must report one package")
  assert.equal(manifest.name, "@tevm/effect")
  assert.equal(pack.version, manifest.version, "npm pack must preserve the declared version")
  assert.equal(manifest.type, "module")

  const packedPaths = new Map(pack.files.map(({ path, size }) => [path, size]))
  const codeEntries = {
    ".": "index",
    "./platform/node": "platform/node",
    "./platform/wasm": "platform/wasm",
    "./replay": "replay/index",
    "./testing": "testing/index",
    "./voltaire": "voltaire/index",
  }
  const assetEntries = {
    "./zevm-call.wasm": {
      types: "./wasm/zevm-call.wasm.d.ts",
      default: "./wasm/zevm-call.wasm",
    },
  }
  assert.deepEqual(
    Object.keys(manifest.exports).sort(),
    [...Object.keys(codeEntries), ...Object.keys(assetEntries), "./package.json"].sort(),
  )
  assert.equal(manifest.exports["./package.json"], "./package.json")
  assert.ok(packedPaths.has("package.json"), "./package.json must be packed")
  assert.ok(packedPaths.has("skills/tevm-effect/SKILL.md"), "skills/tevm-effect/SKILL.md must be packed")

  for (const [subpath, entry] of Object.entries(codeEntries)) {
    const conditions = manifest.exports[subpath]
    assert.deepEqual(Object.keys(conditions), ["types", "import"], subpath)
    assert.equal(conditions.types, `./dist/${entry}.d.ts`, subpath)
    assert.equal(conditions.import, `./dist/${entry}.js`, subpath)
    assert.ok(packedPaths.has(`src/${entry}.vibe`), `${subpath}: missing ./src/${entry}.vibe from npm pack`)
    if (!sourceOnly) {
      for (const condition of Object.keys(conditions)) {
        const target = conditions[condition]
        assert.ok(packedPaths.has(target.slice(2)), `${subpath} (${condition}): missing ${target} from npm pack`)
      }
    }
  }

  for (const [subpath, expected] of Object.entries(assetEntries)) {
    const conditions = manifest.exports[subpath]
    assert.deepEqual(conditions, expected, subpath)
    for (const [condition, target] of Object.entries(conditions)) {
      assert.ok(packedPaths.has(target.slice(2)), `${subpath} (${condition}): missing ${target} from npm pack`)
      assert.ok(packedPaths.get(target.slice(2)) > 0, `${subpath} (${condition}): empty ${target}`)
    }
    assert.ok(
      WebAssembly.validate(readFileSync(join(packageDir, conditions.default))),
      `invalid WebAssembly in ${conditions.default}`,
    )
  }

  assert.equal(manifest.main, manifest.exports["."].import)
  assert.equal(manifest.types, manifest.exports["."].types)

  console.log(`Verified ${sourceOnly ? "source and asset" : "source, ESM, declaration, and asset"} exports in npm pack`)
} finally {
  rmSync(cache, { recursive: true, force: true })
}
