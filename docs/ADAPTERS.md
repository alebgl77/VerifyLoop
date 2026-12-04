# Local CLI integrations

The Codex, Gemini, Qwen and Kimi integrations use two synchronous command hooks. One records the working tree before the agent starts. The other checks the changed working tree with the same Node engine used by Claude Code. No Claude account or Claude executable is required.

## Prepare a trusted project

1. Keep this checkout in a stable location. The two runtime files are `adapters.mjs` and `.claude/scripts/loop.mjs` relative to it. You can also copy just those two files, preserving their layout. The agent's project may be a separate Git repository.
2. Install Node.js 22 or newer, npm and Git on the CLI's PATH. Start in a project with an initial commit and a reviewed `verify:quick` script in the root `package.json`. Run `npm run verify:quick` manually first. It must terminate, return nonzero on failure, and avoid writing to source files. The engine sets `CI=true` and gives the command 90 seconds by default.
3. In the relevant example below, replace **both** instances of `/absolute/path/to/VerifyLoop` with the real checkout directory. For Windows use forward slashes such as `C:/Tools/VerifyLoop`. Keep the escaped quotes for spaces. Use a plain path without shell expansion characters. Merge the event arrays with your existing settings, registering each command only once. Enable these hooks only in trusted projects. The project controls the npm code these commands run.

## Codex CLI

In a trusted local project, use `.codex/hooks.json`. Timeouts are in seconds.

```json
{
  "hooks": {
    "UserPromptSubmit": [
      {"hooks": [{"type": "command", "command": "node \"/absolute/path/to/VerifyLoop/adapters.mjs\" codex", "timeout": 30}]}
    ],
    "Stop": [
      {"hooks": [{"type": "command", "command": "node \"/absolute/path/to/VerifyLoop/adapters.mjs\" codex", "timeout": 150}]}
    ]
  }
}
```

Restart Codex and use `/hooks` to inspect and trust both definitions. Changed definitions may require another review. The adapter maps Codex's `turn_id` to the engine's prompt ID. A Stop decision of `block` asks Codex to continue with the supplied reason. A new submission during an unfinished retry inherits its original baseline and budget. Plan mode, when reported by the host, prevents npm execution. These local command hooks do not run under cloud orchestration.

[Codex hooks reference](https://developers.openai.com/codex/hooks/)

## Gemini CLI

Use `.gemini/settings.json` in the project. Timeouts are in milliseconds.

```json
{
  "hooks": {
    "BeforeAgent": [
      {"hooks": [{"name": "verifyloop-start", "type": "command", "command": "node \"/absolute/path/to/VerifyLoop/adapters.mjs\" gemini", "timeout": 30000}]}
    ],
    "AfterAgent": [
      {"hooks": [{"name": "verifyloop-check", "type": "command", "command": "node \"/absolute/path/to/VerifyLoop/adapters.mjs\" gemini", "timeout": 150000}]}
    ]
  }
}
```

Restart Gemini CLI and check `/hooks panel`. Review the project hooks and trust settings. An AfterAgent decision of `deny` requests a correction using the supplied reason. The adapter never denies BeforeAgent. Gemini's documented payload lacks a stable turn identifier and a plan-mode field. Verification therefore uses session state. Use one active turn per session. Do not assume Gemini plan mode suppresses this command.

[Gemini CLI hooks](https://geminicli.com/docs/hooks/) · [Event reference](https://geminicli.com/docs/hooks/reference/)

## Qwen Code

Merge into `.qwen/settings.json` at the project root. Current command-hook timeouts are in seconds.

```json
{
  "hooks": {
    "UserPromptSubmit": [
      {"hooks": [{"type": "command", "command": "node \"/absolute/path/to/VerifyLoop/adapters.mjs\" qwen", "timeout": 30}]}
    ],
    "Stop": [
      {"hooks": [{"type": "command", "command": "node \"/absolute/path/to/VerifyLoop/adapters.mjs\" qwen", "timeout": 150}]}
    ]
  }
}
```

Open `/hooks` to review the configuration, and approve the relevant project hooks. Repeated tool-result submissions can invoke UserPromptSubmit again. VerifyLoop preserves the unfinished baseline and uses `prompt_id` when supplied. Hooks marked with a subagent ID are skipped so they cannot replace the parent baseline. An active background agent can defer verification. Qwen applies its own blocking cap independently.

[Qwen Code hooks](https://qwenlm.github.io/qwen-code-docs/en/users/features/hooks/)

## Kimi Code CLI

Kimi configures hooks at user level. Add these two entries to `~/.kimi-code/config.toml`. Replace both occurrences of `/absolute/path/to/trusted-project` with the **exact local Git project root** you reviewed. This is a separate path from VerifyLoop itself. Always launch Kimi in that project root. Commands for other directories skip verification. Use a local session only. In a remote session, Kimi runs hooks on the local computer.

```toml
[[hooks]]
event = "UserPromptSubmit"
command = 'node "/absolute/path/to/VerifyLoop/adapters.mjs" kimi "/absolute/path/to/trusted-project"'
timeout = 30

[[hooks]]
event = "Stop"
command = 'node "/absolute/path/to/VerifyLoop/adapters.mjs" kimi "/absolute/path/to/trusted-project"'
timeout = 150
```

Restart Kimi after editing the TOML. Kimi allows **one** automatic Stop continuation. The adapter returns a structured denial on the initial failed check, then runs the check again after an edit. A continuation cannot request another retry. The documented Stop protocol has no success or warning notification field. Run `npm run verify:quick` yourself to see the final result. Silence is inconclusive. Turn IDs are only documented for Stop out of the two events, so avoid concurrent turns in a session.

[Kimi Code CLI hooks](https://moonshotai.github.io/kimi-code/en/customization/hooks)

## Muse Code

Meta documents project hooks and event names. The public guide does not establish the exact Stop payload and decision format. The [Muse wrapper](../muse.mjs) uses the documented headless command instead. It needs a native `muse` executable on PATH and the full checkout. Start in a trusted project with a task file you have reviewed.

```sh
node /opt/VerifyLoop/muse.mjs --prompt-file task.txt
```

This checks prerequisites only. Add `--run` to start Muse with your existing account. This can incur provider charges and change your project. The wrapper checks for changes to the project’s npm scripts, then runs VerifyLoop if Muse exits successfully. The label records your selection without changing it. The wrapper does not automatically retry the model.

```sh
node /opt/VerifyLoop/muse.mjs --prompt-file task.txt --run --model "Muse Wonder" --report ../muse-result.html
```

The test suite substitutes a local process fixture on Linux and macOS. It does not send a live prompt. You can also use the two commands directly.

```sh
muse exec "Implement the requested change and run the focused tests." &&
  node "/absolute/path/to/VerifyLoop/verifyloop.mjs" check --agent "Muse Code"
```

Replace the prompt with your task. The second process checks the final working tree when Muse exits successfully. Its exit status determines whether verification succeeded. Review changes to npm scripts before checking unfamiliar code. For that review, run the two commands separately. This pairing has no automatic retries.

[Muse Code hooks and headless execution](https://dev.meta.ai/docs/muse-code/extending)

## Validate on your machine

From this checkout, run `node --test test/adapters.test.mjs`. The tests send representative JSON events through the adapters and real engine into disposable Git/npm projects. They do not start an authenticated agent session.

Then check each configured hook client in a disposable project branch.

- Ask a read-only question. Expect no npm run when the fingerprint is unchanged.
- Ask for a small edit covered by a passing test. Check for a PASS message with a fingerprint where supported. Use the manual check for Kimi. The CLI may style system messages as warnings.
- Introduce a failing case without editing npm scripts. Expect a correction request. If the files remain unchanged, the next check reports UNVERIFIED without re-running npm. With further edits, the hook can ask for at most two continuations (one in Kimi) in one uninterrupted failure sequence.
- Confirm that the next successful run actually tests the required behavior. A pass applies to the working tree snapshot only. Require CI on the candidate commit.

A missing or interrupted hook cannot guarantee a result. Another hook or the CLI can change how continuation requests are handled. Unfinished checks can carry forward to the next submission. These adapters do not install skills, control browser automation, or forward prompt text to the engine. Separate worktrees are recommended for parallel changes. State is keyed by CLI and session within the current worktree.
