# Verify changes

- Answer read-only questions directly.
- Before editing, state the observable outcome and how to check it. Ask for
  clarification if ambiguity affects an interface contract or puts data at risk.
- Keep the diff focused. Preserve existing work and quality checks.
- For a bug, reproduce the failure and add a failing regression test when possible.
  Fix the cause, then rerun the test.
- Use `/check-project` for behavior changes. Run focused tests before reporting
  completion. The `Stop` hook runs the quick checks afterward.
- If the user asks for a commit, run `npm run verify:quick` before committing.
  The `Stop` hook runs after tool calls and cannot enforce this step.
- Report the commands you ran, the results you observed and any limitations.
  Never predict the hook outcome. Mark unavailable required checks as `UNVERIFIED`.
- Never reset a shared database, disable authentication or weaken tests to get
  a passing result. Keep customer data and secrets out of published evidence.
