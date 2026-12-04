# What does a pass mean?

[Home](../README.md) · [Host configurations](ADAPTERS.md) · [Benchmark](BENCHMARK.md)

A local pass means that the configured command exited with zero on a stable, Git-visible working tree. A test suite can pass with missing assertions. Check critical behavior separately and rerun required checks on the actual commit in CI.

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

The core can request two continuations on successive changes. Kimi permits one. A blocked check with no new edits ends the retry sequence. The budget does not limit tool calls or tests started manually. An interruption can prevent Stop from running. A warning may arrive after the agent drafted its final answer.

## What the fingerprint sees

The engine hashes the HEAD tree, Git porcelain v2 records, index object IDs and visible file contents for modified or untracked files. Documentation changes count. It checks the active worktree from the hook payload against the original repository. An index mismatch on the same path prevents a local pass. A working tree check does not reconstruct the candidate commit.

Ignored untracked files, environment changes and external services fall outside the fingerprint. A temporary write reverted between snapshots can go unnoticed. Review modified submodules, special files, undecodable paths and changed files larger than 32 MiB manually.

## Session and runtime limits

Each session keeps hashes, identifiers and counters under `claude-quick-check-v2/` inside its worktree's Git directory. The engine discards test output and does not store prompt text. A pending baseline can survive another submission, so even a question after interruption may trigger checks. Choose a separate worktree per task. Simultaneous events have no distributed lock.

Each Git command has 6 seconds. The quick check has 90 seconds by default. Set `VERIFY_QUICK_TIMEOUT_MS` to shorten it. Detached processes can outlive the timeout. Run `npm run verify:quick` manually with `CI=true` for diagnostic output. Only enable hooks on trusted code. Changed called programs can execute with your privileges even if the script name stays the same.

## Diagram sources

Open the [editable three-page Draw.io file](diagrams/verification-loops.drawio) to revise the shapes. Re-export the SVGs separately.

[Claude Code hooks](https://code.claude.com/docs/en/hooks) · [Claude Code skills](https://code.claude.com/docs/en/skills)
