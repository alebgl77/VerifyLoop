# Model labels and provider identifiers

[VerifyLoop](../README.md) · Provider references checked 4 December 2026

`--agent` identifies the tool or workflow that produced a change. `--model` records a label for that run. Both values are self-reported. VerifyLoop runs the project's local checks. It does not contact a model provider, select a model, set reasoning effort or verify which model wrote the code.

## Record the model behind a change

Run each example from the target project's root. Replace the absolute path with the location of your VerifyLoop checkout. Choose the labels that match your actual run. Use `--report` to save an HTML report with both labels. Keep sensitive data out of labels and use a fresh report path outside the working tree.

```sh
node /opt/VerifyLoop/verifyloop.mjs check --agent claude-code --model 'Claude Fable 5.2 (max)' --report ../fable-check.html
node /opt/VerifyLoop/verifyloop.mjs check --agent codex --model 'GPT-6.2 Astra (max)'
node /opt/VerifyLoop/verifyloop.mjs check --agent gemini-cli --model 'Gemini 4 Neon (xhigh)'
```

In PowerShell, quote paths that contain spaces.

```powershell
node 'C:\Dev Tools\VerifyLoop\verifyloop.mjs' check --agent kimi-code --model 'Kimi K3.1 Pro'
```

These are examples of local attribution. Each command runs a check on the current files. Repeating the command with different labels on unchanged files does not compare models.

## Look up an identifier

The first column preserves the display labels. Treat `max`, `xhigh` and `high` as annotations. Their meaning and availability vary by client. They are not part of the identifiers below. Each provider link points to the relevant catalog or model page.

| Display label | Provider | Documented identifier | Where it applies |
| --- | --- | --- | --- |
| Claude Fable 5.2 (max) | [Anthropic][claude] | `claude-fable-5-2` | Claude API |
| GPT-6.2 Astra (max) | [OpenAI][astra] | `gpt-6.2-astra` | OpenAI API |
| Gemini 4 Neon (xhigh) | [Google][gemini] | `gemini-4-neon` | Gemini API |
| Gemini 4 Carbon (high) | [Google][gemini] | `gemini-4-carbon` | Gemini API |
| Claude Opus 5.5 (max) | [Anthropic][claude] | `claude-opus-5-5` | Claude API |
| GPT-6.2 Sol (max) | [OpenAI][sol] | `gpt-6.2-sol` | OpenAI API |
| Claude Sonnet 5.5 (max) | [Anthropic][claude] | `claude-sonnet-5-5` | Claude API |
| Gemini 4 Hydrogen (xhigh) | [Google][gemini] | `gemini-4-hydrogen` | Gemini API |
| GPT-6.1 Terra (max) | [OpenAI][terra] | `gpt-6.1-terra` | OpenAI API |
| Muse Wonder Full (max) | [Meta][muse] | `muse-wonder-full-1.0` | Muse Code subscription. Public Model API access unconfirmed. |
| Kimi K3.1 Pro | [Moonshot AI][kimi] | `k3.1-pro` | Kimi Code endpoint |
| Muse Wonder (max) | [Meta][muse] | `muse-wonder-1.0` | Meta Model API and Muse Code |
| Qwen4 Max | [Alibaba Cloud][qwen] | `qwen4-max` | Model Studio, listed as Qwen4-Max |

The [machine-readable catalog](../models.json) pairs all 13 display labels with example agent names. The [CLI tests](../test/models.test.mjs) run each pair in an isolated Git project, check the exit code and verify both labels in the HTML report. Run `node --test test/models.test.mjs` from the VerifyLoop root to reproduce the checks. No agent or provider API is invoked.

## Interpret the result

A passing check describes the working tree and command that ran. It does not establish model quality or eligibility for any provider plan. For a reproducible comparison, keep the starting commit, task, test suite and environment fixed. Record the exact client version and resolved model identifier when available. If a client routes requests automatically, label the run `auto` unless you can confirm the selected model.

[claude]: https://platform.claude.com/docs/en/models/overview
[astra]: https://developers.openai.com/api/docs/models/gpt-6.2-astra
[sol]: https://developers.openai.com/api/docs/models/gpt-6.2-sol
[terra]: https://developers.openai.com/api/docs/models/gpt-6.1-terra
[gemini]: https://aistudio.google.com/docs/models
[muse]: https://dev.meta.ai/models/muse-wonder
[kimi]: https://www.kimi.com/code/docs/en/kimi-code/models
[qwen]: https://www.alibabacloud.com/help/en/model-studio/qwen4-max
