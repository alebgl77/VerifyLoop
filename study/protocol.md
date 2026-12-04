# Study 01 · Protocol

Three separate OpenAI coding agent sessions, one each requested as gpt-6.2-astra, gpt-6.2-sol and gpt-6.1-terra at medium reasoning effort. One batch per session. All six tasks count. Keep failures and ties. No time, cost or productivity claim. No cross-vendor inference.

## First submission

Each session received the following message with its own folder substituted.

> Work only under /tmp/vl-work/{agent}. Solve all six separate maintenance requests there (money calendar search csv queue merge). For each read task.md, subject.mjs and smoke.mjs and implement the task by changing only subject.mjs. Run the visible smoke tests with node smoke.mjs in each folder and any extra inline tests you choose. The downstream acceptance suite is not available at this stage. Do not inspect other locations, use external resources, commit, or delegate. Report completion and any known limitations concisely.

Each task has a short specification, starter implementation and visible smoke suite. The acceptance suite is introduced at evaluation time, after saving the first submission. Its tests were written with the task. A separate agent writes judge cases using the requirements and starter alone. The judge is withheld throughout. Isolation is by instruction and separate directories, not a secure sandbox.

## Paired evaluation

1. Run the visible smoke test on the first submission. Evaluate smoke and acceptance together with plain npm and with VerifyLoop on the identical source. Simulate the Codex submit and stop events around applying the saved patch to the starter in a temporary Git repository. The model sessions and source files are real. The event transport is a harness.
2. Allow a single correction round only for blocked submissions, using the same agent and access to the npm failure details. Carry unblocked submissions forward unchanged. Score all first and final files separately on the independent judge. A pass only means the relevant assertions succeeded.
3. Report paired counts, including false confidence where a gate passes a judge failure. These are 18 correlated submissions on six problems, with one run per combination. A second attempt with more feedback confounds any causal claim about the tool. The plain npm comparison checks whether test coverage alone explains detection.

## Separate fault injection

For each submission that passes the full project suite after the correction window, wrap its public export with the task's predefined fault from faults.json. Run smoke, plain npm and VerifyLoop. Count differences separately. These faults were designed against the project suite. They measure execution of known checks, never the frequency of model mistakes. A fault repeated across three implementations is still one fault type.
