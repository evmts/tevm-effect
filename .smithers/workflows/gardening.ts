import { Flow } from "@smthrs/flow"
import { Node } from "@smthrs/plan"
import { CiJob } from "@smthrs/sandbox"
import { Schema } from "effect"

const promptCheck = CiJob.make("gardening-prompt", {
  steps: [
    {
      name: "verify-prompt",
      run: "test -s .smithers/prompts/gardening.md && head -n 5 .smithers/prompts/gardening.md"
    },
    {
      name: "verify-docs-and-wasm",
      run: "test -s README.md && test -s docs/post-quantum.md && test -s wasm/zevm-call.wasm"
    }
  ]
})

const vibeChecks = CiJob.make("vibelang-hygiene", {
  steps: [
    {
      name: "install-deps",
      run: "pnpm install --frozen-lockfile"
    },
    {
      name: "build-typecheck-lint-format",
      run: "pnpm run build && pnpm run typecheck && pnpm run lint && pnpm run format:check"
    },
    {
      name: "verify-exports-and-tests",
      run: "node scripts/check-package-exports.mjs && pnpm exec vitest run --exclude src/voltaire/voltaire-effect-interop.test.vibe"
    }
  ]
})

export default Flow.make("gardening", {
  description:
    "Daily repository gardening for evmts/tevm-effect: prompt integrity, VibeLang build/typecheck/lint/format, export parity, and hermetic tests.",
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
    promptCheck: CiJob.Result,
    vibeChecks: CiJob.Result
  }),
  body: () =>
    Node.all({
      promptCheck: promptCheck.call(),
      vibeChecks: vibeChecks.call()
    })
})
