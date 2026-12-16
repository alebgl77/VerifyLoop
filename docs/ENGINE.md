# What does a pass mean?

[Home](../README.md) · [Host configurations](ADAPTERS.md) · [Benchmark](BENCHMARK.md)

A local pass means that the configured command exited with zero on a stable, Git-visible working tree. A test suite can pass with missing assertions. Check critical behavior separately and rerun required checks on the actual commit in CI.

## Component boundaries

The layout borrows the separation of hooks, scripts, skills and evaluations from [Spotify Shunt](https://github.com/spotify/portal-ai-plugins/tree/aa252eb21df5bbf32b0beb45f84a2c03341ccad8/plugins/shunt). VerifyLoop uses Node, Git and npm locally. The installation paths and host protocols are unchanged.

- **Host integration.** [Claude settings](../.claude/settings.json) register the two events. [Adapters](../adapters.mjs) translate other clients' inputs, budgets and responses. [Muse](../muse.mjs) runs a separate explicit workflow.
- **Shared operations.** [The engine](../.claude/scripts/loop.mjs) exports the Git snapshot, protected-file helpers and `runNpm`. [The CLI](../verifyloop.mjs) consumes these directly. Importing the engine never reads hook input. Running it as a command handles one event.
- **Decisions.** The hook reserves a check under the session lock, runs npm outside it and rechecks ownership before publication. The pure function `decideCheck` receives evidence and a retry budget. It performs no Git, disk or process operations. A signal interruption yields UNVERIFIED and consumes no correction request.
- **Functional review.** [The skill](../.claude/skills/check-project/SKILL.md) describes the behavior to observe. Only the project defines what `verify:quick` runs.
- **Evidence.** [Automated tests](../test/) check individual contracts. [Scenarios](../evals/scenarios.json) drive the real installed hook through the [runner](../evals/runner.mjs). The [study](../study/) replays saved agent submissions separately.

The hook deliberately ships as a single file. Keep evaluation code out of the installed path. For a newly observed failure, write the smallest reproducible case, confirm it fails, change the relevant rule, then run the full catalog. Require an explicit review before changing an expected decision.

## Hook architecture

![Claude Code hook architecture, with a baseline at submit and a working tree comparison at Stop](diagrams/architecture.svg)

The diagram shows the Claude Code path. Other adapters translate their host events into inputs for the same [engine](../.claude/scripts/loop.mjs). The standalone CLI and Muse wrapper check the working tree explicitly, without using turn state.

## Decisions at Stop

![Decision flow for a no-op, cached result, pass, correction request or unverified result](diagrams/stop-decisions.svg)

| Observation | Outcome |
| --- | --- |
| The current fingerprint matches the baseline | Skip npm. Silence is inconclusive. |
| Same state as the previous pass in this turn | Report the previous pass without rerunning tests. |
| Zero exit status and a stable fingerprint | Report a local pass if no partial staging conflict was detected. |
| Ordinary failure with retries left | Ask the agent for a correction. A change is needed for a fresh attempt. |
| Timeout, changed npm scripts, mutation during checks, missing baseline or inconsistent session | Withhold a pass. Review the reason before retrying manually. |

## A failed check and a correction

![The first check fails. Claude changes the code and the next check passes on a new state.](diagrams/retry-sequence.svg)

The core can request two continuations on successive changes. Kimi permits one. The hook remembers up to two stable failure fingerprints in the pending sequence. Returning to any of them ends the sequence with UNVERIFIED. A new state still gets checked. A successful run clears the failure history. A transient failure may require a manual rerun. A commit change during execution invalidates the result even when the tree is identical. Reusing a pass also requires the same HEAD. The budget does not limit tool calls or tests started manually. An interruption can prevent Stop from running. A warning may arrive after the agent drafted its final answer.

## What the fingerprint sees

The engine hashes the HEAD tree, Git porcelain v2 records, index object IDs and visible file contents for modified or untracked files. Documentation changes count. It checks the active worktree from the hook payload against the original repository. An index mismatch on the same path prevents a local pass. A working tree check does not reconstruct the candidate commit.

Ignored untracked files, environment changes and external services fall outside the fingerprint. A temporary write reverted between snapshots can go unnoticed. Review modified submodules, special files, undecodable paths and changed files larger than 32 MiB manually.

## Protected files

Set `verifyloop.protectedFiles` in the root `package.json` to an array of exact project-relative paths with forward slashes. No default files, directory expansion or globs. Use regular files up to 32 MiB each. Missing files, symlinks, parent traversal and invalid declarations prevent verification.

The hook hashes the sorted, deduplicated names and their SHA-256 content digests at Submit, before any skip or cached success, and after the check. For fixed files, only aggregate hashes enter session state. Explicitly protected ignored files are included. A change to the file set or fixed content returns UNVERIFIED. Review intentional updates before starting another turn. Changes already present at Submit are part of that baseline.

The standalone CLI has no Submit event. It checks the declaration and Git-tracked files against HEAD and compares content digests across the run. An ignored, untracked reference has no committed baseline. The CLI and hook share Git fingerprinting, protected-file validation and process-tree termination. Keep the engine file alongside the CLI in its original directory.

This check cannot detect edits reverted between observations or guarantee that the command executes every assertion. Use independent CI for the candidate commit. The adaptive behavior stays within a pending sequence. After two different failures the guidance asks the agent to reconsider its diagnosis. No model calls, cross-project history or automatic test rewrites are involved.

## Numeric thresholds

An optional `verifyloop.thresholds` map names a subset of `protectedFiles`. Each entry lists every field of a flat JSON object and its direction. A minimum (`min`) can rise. A maximum (`max`) can fall. Each edited file must improve at least one bound without weakening any other bound. Only CRLF versus LF is ignored for this comparison. A change while npm runs invalidates the evidence, even if stricter.

Use simple ASCII keys beginning with a letter, followed by letters, digits, hyphens or underscores. Use plain decimal numbers that round-trip through JavaScript's decimal representation, up to 32 characters each and within the safe integer magnitude. Trailing fractional zeros are accepted. Duplicate, escaped, extra or missing keys, nested objects, exponent notation and threshold files over 65,536 characters are rejected.

The hook stores the signed numeric bounds and file digests at Submit and before running each accepted attempt. After a failure, lowering a minimum from 0.95 to 0.91 is rejected even if the turn began at 0.80. A fresh turn can establish a new baseline. Upgrade installed hook copies explicitly, preserving local settings.

For CI, pass exactly one `--base` with the full lowercase ID of a reviewed commit available locally. The CLI checks that commit against HEAD, then HEAD against the working copy. It checks the declared paths, directions and npm scripts and rejects staged protected edits that differ from the working copy. Fixed files are checked against Git blob IDs, allowing CRLF checkout conversion for text. The HTML report identifies the initial HEAD and the resolved baseline, even when a criteria mismatch prevents npm from running. It distinguishes a skipped command, an attempt without an exit code and a completed command. A zero exit can still yield UNVERIFIED if the tree changes. Tightened bounds appear only after the initial criteria check succeeds. The CLI does not retain history between commands or inspect intermediate commits.

Use a trusted verifier and workflow outside the proposed changes. Protect the evaluator, test data and dependencies that define the metric. VerifyLoop checks how declared numbers move. It cannot prove that the evaluator reads them, that the dataset is representative or that unprotected code is honest. Run untrusted project scripts in isolation without secrets. A legitimate change to a metric definition requires separate review.

Run `node --test test/governance.test.mjs` to reproduce the decisions in temporary Git repositories.

## Session and runtime limits

Each session keeps hashes, optional numeric bounds, identifiers and counters under `claude-quick-check-v2/` inside its worktree's Git directory. The engine discards test output and does not store prompt text. A pending baseline can survive another submission, so even a question after interruption may trigger checks. Choose a separate worktree per task. A local per-session directory lock protects reservation and publication. npm runs outside the lock. Concurrent Stop events for the same active check receive UNVERIFIED. A newer submit can supersede the previous result. Separate sessions are independent. If a hook is killed while holding the lock, start a fresh session. VerifyLoop never steals a lock based on elapsed time.

Each Git command has 6 seconds. The quick check has 90 seconds by default. Set `VERIFY_QUICK_TIMEOUT_MS` to shorten it. On Windows the timeout handler tries taskkill and, if that fails, an optional PowerShell 7 process-tree stop. Shutdown can add up to 6.5 seconds. Detached or protected processes can outlive the timeout. Run `npm run verify:quick` manually with `CI=true` for diagnostic output. Only enable hooks on trusted code. Changed called programs can execute with your privileges even if the script name stays the same.

## Diagram sources

Open the [editable three-page Draw.io file](diagrams/verification-loops.drawio) to revise the shapes. Re-export the SVGs separately.

[Claude Code hooks](https://code.claude.com/docs/en/hooks) · [Claude Code skills](https://code.claude.com/docs/en/skills)
