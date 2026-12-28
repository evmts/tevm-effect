// Installs one packed @tevm/effect tarball into an empty project with the
// published peers, then proves a consumer can use it: every code entry point
// imports, TypeScript checks action types, the WASM asset resolves, and the
// skill examples print what their `// =>` comments say. The release workflow
// runs this on the exact archive it publishes.
//
// Usage: node scripts/release-smoke.mjs path/to/tevm-effect-X.Y.Z.tgz
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const archive = process.argv[2]
assert.ok(archive, "usage: node scripts/release-smoke.mjs <tarball>")
const tarball = resolve(archive)
const root = fileURLToPath(new URL("../", import.meta.url))
const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
assert.equal(basename(tarball), `tevm-effect-${manifest.version}.tgz`, "tarball does not match package.json version")

// Peers pinned to the published versions this release was built against.
const peers = ["effect@4.2.1", "@effect/platform-node@4.2.1", "@evmts/zevm@0.2.0", "@tevm/voltaire@0.7.0"]
const compiler = "typescript@5.9.3"
const project = mkdtempSync(join(tmpdir(), "tevm-effect-consumer-"))
const plainEnv = Object.fromEntries(
  Object.entries({ ...process.env, FORCE_COLOR: "0" }).filter(([key]) => key !== "NO_COLOR" && key !== "NODE_DISABLE_COLORS"),
)

try {
  writeFileSync(join(project, "package.json"), JSON.stringify({ name: "consumer", private: true, type: "module" }))
  execFileSync("npm", ["install", "--no-audit", "--no-fund", "--ignore-scripts=false", tarball, ...peers, compiler], {
    cwd: project,
    stdio: "inherit",
  })

  const installed = JSON.parse(readFileSync(join(project, "node_modules/@tevm/effect/package.json"), "utf8"))
  assert.equal(installed.name, "@tevm/effect")
  assert.equal(installed.version, manifest.version)

  copyFileSync(join(root, "scripts/release-consumer.ts"), join(project, "consumer.ts"))
  const tsc = join(project, "node_modules/typescript/bin/tsc")
  const options = ["--noEmit", "--strict", "--target", "ES2022", "--module", "NodeNext"]
  execFileSync(process.execPath, [tsc, ...options, "consumer.ts"], {
    cwd: project,
    stdio: "inherit",
    env: plainEnv,
  })
  console.log("TypeScript verified block and transaction declarations")

  const entries = Object.keys(installed.exports).filter((key) => key !== "./package.json" && !key.endsWith(".wasm"))
  const probe = [
    `import assert from "node:assert/strict"`,
    `import { readFileSync } from "node:fs"`,
    `import { fileURLToPath } from "node:url"`,
    ...entries.map((key, i) => `import * as m${i} from ${JSON.stringify(`@tevm/effect${key.slice(1)}`)}`),
    ...entries.map((key, i) => `assert.ok(Object.keys(m${i}).length > 0, ${JSON.stringify(`${key} exports nothing`)})`),
    `const wasm = fileURLToPath(import.meta.resolve("@tevm/effect/zevm-call.wasm"))`,
    `assert.ok(WebAssembly.validate(readFileSync(wasm)), "zevm-call.wasm is not a valid WebAssembly module")`,
    `console.log("imported", ${JSON.stringify(entries.join(" "))})`,
  ].join("\n")
  writeFileSync(join(project, "probe.mjs"), probe)
  execFileSync(process.execPath, ["probe.mjs"], { cwd: project, stdio: "inherit", env: plainEnv })

  const examples = readdirSync(join(root, "examples/skill")).filter((name) => name.endsWith(".mjs")).sort()
  assert.ok(examples.length >= 2, "expected at least two skill examples")
  for (const name of examples) {
    const source = join(root, "examples/skill", name)
    copyFileSync(source, join(project, name))
    const expected = [...readFileSync(source, "utf8").matchAll(/\/\/ => (.+)$/gm)].map((match) => match[1])
    const stdout = execFileSync(process.execPath, [name], { cwd: project, encoding: "utf8", env: plainEnv })
    assert.deepEqual(stdout.trimEnd().split("\n"), expected, name)
    console.log(`${name}: ${expected.length} lines match`)
  }
  console.log(`Verified ${basename(tarball)} (${statSync(tarball).size} bytes) in a clean consumer project`)
} finally {
  rmSync(project, { recursive: true, force: true })
}
