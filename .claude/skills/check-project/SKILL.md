---
name: check-project
description: Verify a fix or feature with a focused test and direct observation of the changed behavior. Use before reporting completion.
---

Requested scope — $ARGUMENTS

1. State the expected outcome for the main scenario and one relevant edge case.
2. Review the diff and available scripts. Isolate test data.
3. Reproduce the defect when possible. Run the focused test once with watch mode off and record its exit code.
4. Follow the `run-<project>` recipe or documented end-to-end test. Observe the result directly.
   If you cannot exercise the behavior, identify the missing evidence. The user can invoke `/verify` explicitly.
   - **API** — Check the status, relevant response fields and one expected error response.
   - **UI** — Replay the user journey, check the visible result and inspect relevant console errors.
     For visual changes, include a screenshot free of personal data when possible.
   - **CLI** — Compare the output and exit code with the expected values.
5. If a server is required, set a readiness timeout. Stop only services you started.
   Never reset a shared database.
6. On failure, fix the cause and rerun the scenario. After two unsuccessful fixes or if a prerequisite
   is missing, report `UNVERIFIED`, explain the blocker and name the next action.
7. Summarize the evidence you observed. Separate passed checks from missing checks.
   Propose improvements to this procedure separately.
