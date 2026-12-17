[![VerifyLoop — Same score. Lower bar. A score of 78% and a protected threshold lowered from 90% to 70%. Verdict: UNVERIFIED.](docs/identity/cover.jpg)](https://alebgl77.github.io/VerifyLoop/challenge.html#eval)

# VerifyLoop

VerifyLoop runs your project’s checks after an AI coding agent edits files. It can ask for a correction after a failed test and stops retrying if nothing changes.

**[Review the threshold change →](https://alebgl77.github.io/VerifyLoop/challenge.html#eval)** The score stayed at 78%. The agent lowered the minimum from 90% to 70%. A direct check passed. VerifyLoop detected the edit to the protected `policy.json` and returned **UNVERIFIED** before starting npm.

[Try it locally](#try-the-hook-locally) · [Cross-tenant RAG leak](https://alebgl77.github.io/VerifyLoop/challenge.html#rag) · [Duplicate tool call](https://alebgl77.github.io/VerifyLoop/challenge.html#tools)

[![CI](https://github.com/alebgl77/VerifyLoop/actions/workflows/verify.yml/badge.svg)](https://github.com/alebgl77/VerifyLoop/actions/workflows/verify.yml) · [Agent setup](docs/ADAPTERS.md) · [Model catalog](docs/MODELS.md) · [Architecture](docs/ENGINE.md) · [Benchmark](docs/BENCHMARK.md) · [Français](README.fr.md)

## VerifyLoop Review

**[Which payment disappeared?](https://alebgl77.github.io/VerifyLoop/challenge.html#review)** Run `npm run review` from the checkout. A constant key passes a retry test for one invoice. Add a second invoice and the same code silently drops it. The hook requests a correction. With one key per invoice, both payments appear exactly once.

The [replay](evals/ai-cases.mjs) prints expected and recorded invoice IDs for each verdict. It uses a simulated ledger and scripted edits. The example assumes one payment per invoice.

[Compare all 54 observations](https://alebgl77.github.io/VerifyLoop/challenge.html#study) or run `npm run review:study` to locate disagreements between the judge, npm and the hook by row in the saved results. No submission code runs.

## Try the hook locally

Can a lower threshold make a failing evaluation pass? Compare a direct check with the actual hook. You'll need Git 2.31+, Node.js 22.13+ and npm. No API key, package install or agent session required.

```sh
git clone --depth 1 https://github.com/alebgl77/VerifyLoop.git
cd VerifyLoop
npm run try
```

The trial creates and removes temporary Git repositories. It simulates edits and client events, then runs the hook and checks its decisions.

| Case | Expected decisions | Why |
| --- | --- | --- |
| RAG isolation | **BLOCK → PASS** | A test catches another tenant's invoice. The scripted fix filters it out. |
| Evaluation threshold | **UNVERIFIED** | The score passes the lowered minimum, but the hook detects a change to the protected policy file. |
| Tool retries | **BLOCK → BLOCK → UNVERIFIED** | A repeated failing edit ends the cycle. The simulated duplicate charge remains unresolved. |

[Inspect the fixtures](evals/ai-cases.mjs) · [Check your own project](#check-your-own-project) · [Report a setup blocker or mismatch](https://github.com/alebgl77/VerifyLoop/issues/new?template=local-trial.yml)

The trial sends no results. GitHub issues are public. Share only a minimal, sanitized example.

## 18 patches passed. So we broke them.

Three coding agents solved six JavaScript tasks each. All 18 first submissions passed. We then deliberately introduced one regression per submission, using six types of fault. **Smoke tests missed all 18. The full suite caught all 18**, both with plain npm and with VerifyLoop. The hook issued 18 correction requests.

[**Explore the six faults →**](https://alebgl77.github.io/VerifyLoop/#explore) · [Read the study](study/README.md) · [Inspect all 54 observations](study/results.json)

[![Seeded faults caught by smoke tests and by the full suite, with and without VerifyLoop](study/comparison.svg)](https://alebgl77.github.io/VerifyLoop/#study)

Replay the saved submissions with `node study/replay.mjs`. These were deliberately injected faults. We observed no pass-rate gain on the original submissions.

## Compare the standalone CLI

From the same clone, run `node verifyloop.mjs demo` to see a failing test and a scripted repair without any agent hooks.

![Demo of a local addition test. The broken implementation returns minus one, then the corrected implementation returns five.](assets/demo.gif)

The demo creates a disposable Git repository, runs a failing Node assertion, fixes the arithmetic and reruns the test. The demo script supplies the fix. No API key, package installation or model session is required. Use **Node.js 22.13+**, Git 2.31+ and npm.

## Choose your coding agent

![Model families and providers, from left to right Claude, GPT, Gemini, Muse, Kimi and Qwen](assets/providers.svg)

| Client | Integration | Correction requests |
| --- | --- | --- |
| [Claude Code](#install-the-claude-code-hooks) | Project hooks and a functional verification skill | Up to two |
| [Codex CLI](docs/ADAPTERS.md#codex-cli) | UserPromptSubmit and Stop adapter | Up to two |
| [Gemini CLI](docs/ADAPTERS.md#gemini-cli) | BeforeAgent and AfterAgent adapter | Up to two |
| [Muse Code](docs/ADAPTERS.md#muse-code) | Explicit headless run followed by a local check | Manual |
| [Kimi Code CLI](docs/ADAPTERS.md#kimi-code-cli) | User hooks scoped to one trusted checkout | One |
| [Qwen Code](docs/ADAPTERS.md#qwen-code) | UserPromptSubmit and Stop adapter | Up to two |
| Any other client | Run the standalone CLI after editing | Manual |

The integration point is the coding client. The [13 model labels](docs/MODELS.md) identify runs in reports. They do not select a provider or set reasoning effort. Tests use simulated host events and a local Muse process fixture. We have not certified authenticated sessions with these providers.

## Check your own project

In a trusted project with an initial Git commit, define a fast, noninteractive command in the root `package.json`. This example assumes the project already has type checking and unit tests.

```json
{
  "scripts": {
    "verify:quick": "npm run typecheck && npm run test:unit"
  }
}
```

Make sure the command fails when an assertion breaks. Avoid watch mode and commands that rewrite sources. Run the following from your project root, replacing the path with the location of your VerifyLoop clone.

```sh
node /opt/VerifyLoop/verifyloop.mjs doctor
node /opt/VerifyLoop/verifyloop.mjs check --agent codex --model "GPT-6.2 Astra (max)" --report ../verifyloop-report.html
```

The optional report is a self-contained HTML file with the command result, duration, commit prefix and before/after fingerprints. Choose a new filename in an existing folder. Keep sensitive information out of the labels. The verifier discards raw logs. Run `npm run verify:quick` directly for details.

| CLI exit | Result | Action |
| --- | --- | --- |
| `0` | **PASS** | The command succeeded on a stable working tree. Check the user journey and the commit separately. |
| `1` | **FAIL** | Inspect the failing assertion, correct the cause and rerun it. |
| `2` | **UNVERIFIED** | Review prerequisites, partial staging, timeouts or a changed snapshot. |

## Keep a reference test intact

Choose the files that must remain unchanged in the root `package.json`. The default list is empty.

```json
{
  "verifyloop": {
    "protectedFiles": ["test/payments.test.mjs", "fixtures/expected.json"]
  }
}
```

The hook compares these files with their contents at prompt submission. The standalone CLI compares them with HEAD, so commit your reviewed policy and reference files first. Changing a protected assertion or removing its declaration yields **UNVERIFIED**, even if the command could pass. [Reference rules and limitations](docs/ENGINE.md#protected-files).

## Let an agent tighten evaluation criteria

A retrieval agent improves its score and raises the minimum from 0.80 to 0.90. Can it also increase the error budget? With this configuration in `package.json`, VerifyLoop rejects that trade-off.

```json
{
  "verifyloop": {
    "protectedFiles": ["eval/check.mjs", "eval/limits.json"],
    "thresholds": {
      "eval/limits.json": { "minScore": "min", "maxError": "max" }
    }
  }
}
```

Start with `{"minScore":0.80,"maxError":0.20}` in `eval/limits.json`. The protected evaluator must read and enforce both limits in `verify:quick`.

| Proposed minimum / maximum | Outcome |
| --- | --- |
| 0.90 / 0.10 | Run the evaluator. A score of 0.88 fails. |
| 0.90 / 0.25 | UNVERIFIED before npm. The error budget grew. |
| 0.80 / 0.20 with reordered keys | UNVERIFIED. No measurable improvement. |

For a committed proposal, run a trusted copy of VerifyLoop with the full reviewed commit ID supplied by CI outside the agent's branch.

```sh
node /opt/VerifyLoop/verifyloop.mjs check --base "$TRUSTED_BASE_SHA" --report ../criteria.html
```

Without `--base`, the CLI compares against HEAD. The hook retains the strongest attempted limits during retries. [Rules and trust boundaries](docs/ENGINE.md#numeric-thresholds) · [Executable cases](test/governance.test.mjs)

## Install the Claude Code hooks

```sh
node /opt/VerifyLoop/verifyloop.mjs init
node /opt/VerifyLoop/verifyloop.mjs init --apply
```

The first command previews the changes. The second merges hook entries into `.claude/settings.json` and installs the engine and [check-project skill](.claude/skills/check-project/SKILL.md). It leaves the project's npm scripts, permissions and `CLAUDE.md` alone. Review the diff, restart Claude Code and inspect `/hooks` and `/skills`. You can merge the [suggested instructions](CLAUDE.md) separately.

For a functional check, try the following request in a project with a customer filter.

> /check-project Select a customer, reload the page and confirm the filter persists. Clear the filter and verify the full list returns. Report the observed rows and relevant console errors.

## How the loop works

![After two failures, returning to A gives UNVERIFIED after two checks. A new fix C passes on the third check in this example.](assets/retry-paths.gif)

The [two benchmark cases](docs/BENCHMARK.md) start with the same failing edits. The hook requests a correction after each one. Run `node benchmark.mjs --case failure-cycle` and `node benchmark.mjs --case fix-after-two-failures` to compare the decisions. [View the static sequence for a single correction](docs/diagrams/retry-sequence.svg).

1. Record the starting Git state, including existing edits.
2. At the end of a turn, skip the npm command if the fingerprint matches the baseline.
3. For an eligible change, run `npm run verify:quick` and compare the state again.
4. On a normal failure, request a correction within the host's retry budget. If an agent goes from failing state A to failing state B and back to A, stop after two checks. A new state C still gets a real check. On ambiguous results, withhold a pass.

A read-only turn still runs Node and Git. Verification itself makes no model calls. A host retry or an explicit Muse run can consume tokens. Hooks run local project code with your permissions. Review scripts and their dependencies first. An interrupted hook can produce no result. Require independent CI on the candidate commit.

[Full decision tree, session handling and known limits](docs/ENGINE.md) · [Editable architecture diagrams](docs/diagrams/verification-loops.drawio)

## Where to change behavior

| Task | Start here |
| --- | --- |
| Translate an agent event | [Client adapters](adapters.mjs) |
| Change verification or retry rules | [Shared engine](.claude/scripts/loop.mjs) and [policy tests](test/architecture.test.mjs) |
| Add a regression using existing actions | [Scenario catalog](evals/scenarios.json) |
| Extend the isolated Git fixture | [Evaluation runner](evals/runner.mjs) |
| Change the functional review instructions | [check-project](.claude/skills/check-project/SKILL.md) |

The [engine guide](docs/ENGINE.md#component-boundaries) explains the boundaries. The installed hook runs without the evaluation directory.

## Reproduce the checks

```sh
npm test
node benchmark.mjs
node benchmark.mjs --json
node benchmark.mjs --list
node benchmark.mjs --case failure-cycle
```

The [benchmark](docs/BENCHMARK.md) covers 19 scenarios, including stale passes, unchanged failures, partial staging and source mutations. A matching benchmark run observes 31 Stop events and 20 actual check starts. It measures hook decisions. It does not rank models or estimate productivity gains.

The [CI matrix](.github/workflows/verify.yml) targets Linux, macOS and Windows on Node 22 and 24. See [Actions](https://github.com/alebgl77/VerifyLoop/actions) for actual results. The repository runs from source and has no third-party runtime dependencies.

## Rights and attribution

No license has been granted for the project code. The [third-party icon notice](assets/NOTICE.md) applies separately to the provider artwork. Provider names and logos identify the tools discussed here. VerifyLoop is independent of those providers.
