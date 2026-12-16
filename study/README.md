# What did three coding agents miss?

**No failures on the original tasks.** We asked three agents to repair six JavaScript functions each. All 18 submissions passed the visible checks, the larger project suite and a separately written judge. VerifyLoop requested zero corrections. These tasks cannot tell us which model is better or how much a retry helps.

Then we deliberately introduced one regression per solution. All 18 still passed the smoke tests. The full suite caught every injected fault, whether invoked directly or by VerifyLoop. Only the hook returned a structured request for the agent to continue.

![Number of injected regressions detected by each configuration](comparison.svg)

## Where did the checks disagree?

Run `npm run review:study` to inspect the saved JSON without executing submissions. In [results.json](results.json), observation 2 accepts a seeded refund error. The judge rejects it. In observation 3 the same fault reaches the full suite and npm rejects it. The hook follows npm in both rows. Start by inspecting the refund tests.

Use `node study/review.mjs --json` for one-based row references to both sides of each comparison. To inspect a saved replay, run `node study/review.mjs --stdin --json < replay.json` in a shell with input redirection.

Each agent/task group must contain one original, one fault-smoke and one fault-full observation. The report pairs by identity even when rows move. It counts a coverage difference only when the judge rejects both seeded variants and npm accepts only the smoke variant. Hook disagreements and inconclusive decisions appear separately in the findings. The report assumes the replay used the same fault for both variants. It cannot verify that assumption from the verdicts alone.

## Replay the evidence

From a trusted checkout, use Node.js 22.13+, Git and npm. No API keys or package installation are needed. Review the saved JavaScript before running it. The replay executes code from the fixtures in temporary Git repositories.

```sh
git clone https://github.com/alebgl77/VerifyLoop.git
cd VerifyLoop
node study/replay.mjs
```

The command prints all 54 observations as JSON to stdout, compares them with [the published results](results.json) and exits nonzero on a mismatch. Progress goes to stderr. It replays frozen code and hook decisions. Generating fresh model responses requires separate sessions.

## First submissions · 4 December 2026

| Requested agent configuration | Visible checks passed | Full suite passed | Independent judge passed | Correction requests |
| --- | ---: | ---: | ---: | ---: |
| [GPT-6.2 Astra](astra-before.json) | 6/6 | 6/6 | 6/6 | 0 |
| [GPT-6.2 Sol](sol-before.json) | 6/6 | 6/6 | 6/6 | 0 |
| [GPT-6.1 Terra](terra-before.json) | 6/6 | 6/6 | 6/6 | 0 |

Each link contains the submitted sources and original hook messages. All three sessions used medium reasoning effort. The sessions ran in Codex under one provider. The harness replayed each patch through the Codex adapter with simulated submit and stop events. No native hook installation was measured. The judge ran separately and its results were withheld from the agents. Some obvious cases overlap across suites.

## Fault injection · same 18 solutions

| Configuration | Faults caught | Faulty versions accepted | Hook correction requests |
| --- | ---: | ---: | ---: |
| Smoke tests via npm | 0/18 | 18/18 | N/A |
| Smoke tests via VerifyLoop | 0/18 | 18/18 | 0 |
| Full suite via npm | 18/18 | 0/18 | N/A |
| Full suite via VerifyLoop | 18/18 | 0/18 | 18 |

The independent judge rejected all 18 faulty versions. Each seeded version appears twice in the raw data because it was tested under two project configurations. Count it once per configuration. A block records a request to continue. We did not ask agents to repair the artificial faults.

| Task | Deliberate regression | Example consequence |
| --- | --- | --- |
| Refunds | Return negative zero | A zero share fails strict equality checks using Object.is |
| Billing dates | Shift early years into the 1900s | Year 0099 becomes 1999 |
| Search | Normalize text before mapping offsets | A decomposed accent shifts the highlight |
| CSV import | Strip the leading byte order mark | The first field changes despite a preserve-text contract |
| Job queue | Treat zero as an omitted limit | A paused worker receives jobs |
| Usage windows | Remove reversed intervals silently | Invalid billing data is accepted |

### Try the queue case in your own project

A worker asks for zero jobs. The caller intends to pause processing. A default such as `limit || 10` turns zero into ten. A test with a limit of one stays green. Add a contract test that supplies a ready job and requests zero. Confirm it fails against the broken change, then include it in `verify:quick`.

## What this shows

The tests supply the detection. VerifyLoop connects the result to the agent's stopping decision. With weak assertions the hook gave the same 18 false passes as npm. With strong assertions both detected the same faults. If your existing workflow always runs the same checks and acts on failure, this study demonstrates no additional detection benefit.

There are six distinct, deliberately covered fault types. Repeating them across solutions does not produce 18 independent samples. The tasks were synthetic, the test authors were AI agents, and this was one batch per model. No real-world defect rate, time saving, statistical superiority or vendor ranking follows. The tests do not prove asymptotic performance or full specification compliance.

[Protocol and original prompt](protocol.md) · [Tasks, assertions and judge](tasks.json) · [Fault definitions](faults.json) · [Replay source](replay.mjs) · [Engine benchmark](../docs/BENCHMARK.md)

Collected on Linux with Node.js 24.22.3, npm 11.19.1 and Git 2.56.1 using [engine revision ae2d9e6](https://github.com/alebgl77/VerifyLoop/commit/ae2d9e6cfd80ad3f39346e9f2ea70daf71cd1115). The extra smoke-only hook control was added after seeing the first submissions and before running the injection experiment. This is a descriptive pilot without public preregistration.

**Can you find a counterexample?** [Report a small reproducible case](https://github.com/alebgl77/VerifyLoop/issues/new) with the command, expected decision, observed decision and a minimal public fixture. Omit private source, personal data and credentials.
