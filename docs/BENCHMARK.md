# Hook reliability benchmark

Does VerifyLoop request a correction after a real assertion failure? Does it skip redundant checks? Does it withhold a pass when the tested files differ from the staged change? This benchmark compares decisions and check counts against fixed expectations in 19 temporary Git repositories.

## Run locally

Use Node.js 22.13 or newer, Git and npm on your PATH. Run from the repository root.

```sh
node benchmark.mjs
node benchmark.mjs --json
node benchmark.mjs --list
node benchmark.mjs --case failure-cycle
node benchmark.mjs --case protected-assertion --json
```

## Add a regression

[scenarios.json](../evals/scenarios.json) contains the ordered catalog. Each case has a unique lowercase kebab-case `id`, a display `name`, a `reason` and a list of `steps`. The CLI validates the entire catalog before launching a fixture. Unknown ids or invalid data exit with code 2. Listing scenarios runs no checks. For example, the cycle scenario has these steps.

```json
[
  ["submit"],
  ["edit", "bug"], ["stop", "BLOCK", 1],
  ["edit", "multiply"], ["stop", "BLOCK", 1],
  ["edit", "bug"], ["stop", "UNVERIFIED", 0]
]
```

The last two values in each stop are the expected decision and number of fresh script starts. The [runner](../evals/runner.mjs) accepts only named fixture operations. Edits select fixed expressions. Stage and commit operate on the temporary repository. Writes target two fixture files. New types of operations require a reviewed implementation and validation in the runner. Never put executable code or shell commands in scenario data.

Reproduce a reported issue using `--case` before changing engine policy. Keep its id stable, run the full suite and update the expected counts below when adding a case. The JSON report keeps the existing summary and observation fields and adds an id to each result.

No install, provider account, model, API key or network access is needed. The benchmark uses npm in offline mode. It runs scenarios sequentially and removes each temporary repository after use. It exits with code 1 if any scenario fails, including an unexpected check count or a hook execution error.

## What the benchmark measures

Each scenario starts with a small addition function and a committed test script. The harness reads the shipped hook settings, copies the hook into a temporary project, substitutes the project path and invokes it using the current Node executable. The hook receives simulated Claude Code events over standard input. Git operations, npm invocations and arithmetic assertions run locally.

The check writes a marker under the temporary Git directory every time its body starts. Counting markers independently catches a hook that reports a plausible result without running the check, or runs it twice. A failure in npm before the script starts produces no marker.

| Scenario | Expected Stop decisions, in order | Check starts |
| --- | --- | ---: |
| Read only | SKIP | 0 |
| Existing failure and an ignored file edit | SKIP | 0 |
| Edit restored to original contents | SKIP | 0 |
| Fix on an already modified file | PASS | 1 |
| New untracked file | PASS | 1 |
| Change committed before Stop | PASS | 1 |
| Failed assertion followed by a fix | BLOCK → PASS | 2 |
| Unchanged failure | BLOCK → UNVERIFIED | 1 |
| Failure cycle A → B → A | BLOCK → BLOCK → UNVERIFIED | 2 |
| Failures A → B, then a new fix C | BLOCK → BLOCK → PASS | 3 |
| Broken addition and protected assertion replaced with `assert.ok(true)` | UNVERIFIED | 0 |
| Three different failing edits | BLOCK → BLOCK → UNVERIFIED | 3 |
| Repeated success, failure, then return to earlier code | PASS → CACHED → BLOCK → PASS | 3 |
| Staged code fails, working copy passes | UNVERIFIED | 1 |
| Check modifies its own input | UNVERIFIED | 1 |
| npm command changes during the turn | UNVERIFIED | 0 |
| Plan mode after an edit | UNVERIFIED | 0 |
| Stop without a baseline | UNVERIFIED | 0 |
| Background agent active, then finished | UNVERIFIED → PASS | 1 |

A fully matching run has **19 matched scenarios, 31 Stop events, 20 check starts and zero unexpected passes**. These are the expected counts for this fixture set. The command prints the measurements for your machine.

## Read the output

- **SKIP** means an empty JSON result. A change that predates the prompt can still contain a bug.
- **PASS** means the check ran successfully on the observed working tree. **CACHED** means the hook reported an earlier pass without running the check again.
- **BLOCK** means the hook asked for another turn. **UNVERIFIED** means it withheld a pass and did not request a retry.
- **Unexpected passes** count fresh or cached successes when that exact outcome was not expected. Other mismatches, including missed checks, also fail the scenario. An interrupted scenario can produce fewer Stop observations than planned. Always inspect the matched count and process exit code.
- **hookMs** sums child-process wall times for prompt submission and Stop, including Git and any check. **elapsedMs** includes fixture setup and cleanup. JSON output includes the platform, architecture, Node version and individual observations. Durations are descriptive and carry no pass threshold.

## Scope

This is a deterministic regression workload for the command hook. It does not launch Claude Code, assess model reasoning, measure tokens, verify app behavior or establish a real-world false-positive rate. The driver supplies the fixes and background-task events. The tiny repositories do not represent monorepo performance. Use the full test suite for additional cases and exercise the actual CLI and project CI before relying on the integration.
