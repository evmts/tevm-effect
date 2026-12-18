// Holds skills/tevm-effect/SKILL.md to the built package: every code block is a
// file in examples/skill/ whose output is checked, and every entry point and
// export the skill names exists. Run after `pnpm run build`.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

const root = new URL("../", import.meta.url)
const read = (path) => readFileSync(new URL(path, root), "utf8")
const manifest = JSON.parse(read("package.json"))
const skillPath = "skills/tevm-effect/SKILL.md"
const skill = read(skillPath)
const readme = read("README.md")
const examples = readdirSync(new URL("examples/skill/", root)).filter((name) => name.endsWith(".mjs")).sort()
const blocks = [...skill.matchAll(/```js\n([\s\S]*?)```/g)].map((match) => match[1])
const prose = skill.replace(/```[\s\S]*?```/g, "")
// A parent that sets FORCE_COLOR (nx, turbo, some CI) makes Node colour what
// console.log prints for bigints and booleans. Node also warns on stderr when
// NO_COLOR is set beside FORCE_COLOR, so the examples get FORCE_COLOR=0 alone.
const plainEnv = Object.fromEntries(
  Object.entries({ ...process.env, FORCE_COLOR: "0" }).filter(([key]) => key !== "NO_COLOR" && key !== "NODE_DISABLE_COLORS"),
)

test("the package is built", () => {
  assert.ok(existsSync(new URL("dist/index.js", root)), "run `pnpm run build` first")
})

test("frontmatter names the skill and says when to use it", () => {
  const frontmatter = /^---\n([\s\S]*?)\n---\n/.exec(skill)
  assert.ok(frontmatter, "missing frontmatter")
  assert.match(frontmatter[1], /^name: tevm-effect$/m)
  const description = /^description: (.+)$/m.exec(frontmatter[1])
  assert.ok(description && description[1].length >= 80 && description[1].length <= 1024, "description length")
  assert.match(description[1], /^Use when /)
})

test("every code block is an example file, and every example file is in the skill", () => {
  assert.ok(examples.length >= 2, "expected at least two examples")
  assert.equal(blocks.length, examples.length)
  for (const name of examples) {
    assert.ok(blocks.includes(read(`examples/skill/${name}`)), `${name} is not in the skill verbatim`)
  }
})

for (const name of examples) {
  test(`${name} prints what its comments say`, () => {
    const source = read(`examples/skill/${name}`)
    const expected = [...source.matchAll(/\/\/ => (.+)$/gm)].map((match) => match[1])
    assert.ok(expected.length > 0, "no `// =>` comments")
    const stdout = execFileSync(process.execPath, [fileURLToPath(new URL(`examples/skill/${name}`, root))], {
      cwd: fileURLToPath(root),
      encoding: "utf8",
      env: plainEnv,
    })
    assert.deepEqual(stdout.trimEnd().split("\n"), expected)
  })
}

test("every entry point the skill names is a package export", () => {
  const named = new Set([...skill.matchAll(/@tevm\/effect(\/[\w./-]*[\w])?(?=[`"'\s])/g)].map((match) => `.${match[1] ?? ""}`))
  assert.ok(named.size >= 6, `found only ${[...named].join(", ")}`)
  for (const subpath of named) {
    assert.ok(Object.hasOwn(manifest.exports, subpath), `${subpath} is not in package.json exports`)
  }
  for (const subpath of Object.keys(manifest.exports)) {
    if (subpath !== "./package.json") assert.ok(named.has(subpath), `the skill omits ${subpath}`)
  }
})

test("every name in the entry point table is exported by that entry point", async () => {
  const rows = [...prose.matchAll(/^\| `(@tevm\/effect[\w./-]*)` \| (.+?) \|/gm)]
  assert.ok(rows.length >= 6, "entry point table not found")
  let checked = 0
  for (const [, entry, cell] of rows) {
    if (entry.endsWith(".wasm")) continue
    const exported = await import(entry)
    for (const [, name] of cell.matchAll(/`([A-Za-z_]\w*)(?:\(|`)/g)) {
      if (name === "Common" || name.endsWith("_")) continue
      assert.ok(name in exported, `${entry} does not export ${name}`)
      checked++
    }
  }
  assert.ok(checked >= 10, `checked only ${checked} names`)
})

test("every Common Layer the skill lists is a root export", async () => {
  const core = await import("@tevm/effect")
  const layers = [...prose.matchAll(/`(\w+Common)`/g)].map((match) => match[1])
  assert.ok(layers.length >= 9, `found only ${layers.length}`)
  for (const name of layers) assert.ok(name in core, `@tevm/effect does not export ${name}`)
})

test("the checkout instructions name this version and the packed file", () => {
  const tarball = `tevm-effect-${manifest.version}.tgz`
  for (const [name, text] of [[skillPath, skill], ["README.md", readme]]) {
    assert.ok(text.includes(tarball), `${name} does not name ${tarball}`)
    assert.ok(text.includes("npm view @tevm/effect version"), `${name} does not say how to check the published version`)
  }
  assert.equal(manifest.dependencies.effect, "4.1.1", "the skill and README tell readers to install effect@4.1.1")
  assert.ok(skill.includes("effect@4.1.1") && readme.includes("effect@4.1.1"))
})

test("the package ships the skill and the README links it", () => {
  assert.ok(manifest.files.includes(skillPath), `package.json files must list ${skillPath}`)
  assert.match(readme, /^npx skills add evmts\/tevm-effect --skill tevm-effect$/m)
  assert.ok(readme.includes(`(./${skillPath})`), "README does not link the skill")
})

test("replay and platform/node load without optional peer dependencies installed", () => {
  const rootPath = fileURLToPath(root)
  const sandbox = mkdtempSync(join(tmpdir(), "tevm-effect-skill-no-peers-"))
  try {
    writeFileSync(join(sandbox, "package.json"), JSON.stringify({ name: "no-peers", private: true, type: "module" }))
    const nm = join(sandbox, "node_modules")
    const pkgDir = join(nm, "@tevm", "effect")
    mkdirSync(pkgDir, { recursive: true })
    mkdirSync(join(nm, "@noble"), { recursive: true })
    cpSync(join(rootPath, "package.json"), join(pkgDir, "package.json"))
    cpSync(join(rootPath, "dist"), join(pkgDir, "dist"), { recursive: true })
    cpSync(join(rootPath, "wasm"), join(pkgDir, "wasm"), { recursive: true })
    for (const dep of ["effect", "vibelang-runtime", "@noble/post-quantum"]) {
      symlinkSync(join(rootPath, "node_modules", dep), join(nm, dep), "dir")
    }
    const probe = [
      `import assert from "node:assert/strict"`,
      `const replay = await import("@tevm/effect/replay")`,
      `const node = await import("@tevm/effect/platform/node")`,
      `assert.equal(replay.effectiveGasPrice(10n, undefined, 30n, 2n), 12n)`,
      `assert.equal(typeof node.ZevmBackendNode, "function")`,
      `assert.equal(typeof node.serveJsonRpcNode, "function")`,
    ].join("\n")
    writeFileSync(join(sandbox, "probe.mjs"), probe)
    execFileSync(process.execPath, ["probe.mjs"], { cwd: sandbox, encoding: "utf8", env: plainEnv })
  } finally {
    rmSync(sandbox, { recursive: true, force: true })
  }
})
