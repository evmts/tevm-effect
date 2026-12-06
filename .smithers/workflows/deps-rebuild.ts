import { Flow } from "@smthrs/flow"
import { Node } from "@smthrs/plan"
import { CiJob } from "@smthrs/sandbox"
import { Schema } from "effect"

const upstreamDrift = CiJob.make("upstream-drift", {
  steps: [
    {
      name: "probe-npm-upstream-versions",
      run: [
        "for pkg in @evmts/zevm voltaire-effect vibelang @tevm/voltaire effect; do",
        "  latest=$(npm view \"$pkg\" version 2>/dev/null || echo 'offline')",
        "  echo \"upstream $pkg=$latest\"",
        "done"
      ].join("\n")
    }
  ]
})

const rebuildVerify = CiJob.make("rebuild-and-verify", {
  needs: ["upstream-drift"],
  steps: [
    {
      name: "install-and-build",
      run: "pnpm install --frozen-lockfile && pnpm run build"
    },
    {
      name: "check-package-exports",
      run: "node scripts/check-package-exports.mjs && node scripts/check-package-exports.mjs --source-only"
    },
    {
      name: "typecheck-and-property-tests",
      run: "pnpm run typecheck && pnpm exec vitest run src/services/properties.test.vibe src/testing/memory-backend.test.vibe src/platform/wasm.test.vibe src/replay/replay.test.vibe src/voltaire/post-quantum.test.vibe"
    }
  ]
})

export default Flow.make("deps-rebuild", {
  description:
    "Daily upstream @evmts/zevm, voltaire-effect, and vibelang drift probe, package export verification, typecheck, and property tests.",
  capabilities: ["sandbox:job"],
  modelInvocable: true,
  payload: {
    run: Schema.String,
    repo: Schema.String,
    sha: Schema.String,
    ref: Schema.String,
    event: Schema.String
  },
  success: Schema.Struct({
    upstreamDrift: CiJob.Result,
    rebuildVerify: CiJob.Result
  }),
  body: () =>
    Node.all({
      upstreamDrift: upstreamDrift.call(),
      rebuildVerify: rebuildVerify.call()
    })
})
