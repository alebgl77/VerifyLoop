// Local Codex, Gemini, Qwen and Kimi command hooks. The shared engine owns all
// repository state, script checks, timeouts and continuation budgets.
import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

const engine = fileURLToPath(new URL('./.claude/scripts/loop.mjs', import.meta.url));
const fail = message => ({systemMessage: 'UNVERIFIED — ' + message});
const text = value => typeof value === 'string' && value.trim().length > 0;

function run(host, request) {
  const codex = host === 'codex';
  const gemini = host === 'gemini';
  const qwen = host === 'qwen';
  const kimi = host === 'kimi';
  if (!codex && !gemini && !qwen && !kimi) return fail('Select codex, gemini, qwen or kimi.');
  const event = request?.hook_event_name;
  const start = event === (gemini ? 'BeforeAgent' : 'UserPromptSubmit');
  if (!start && event !== (gemini ? 'AfterAgent' : 'Stop')) {
    return fail('Unexpected hook event. Check the VerifyLoop configuration.');
  }
  if (!text(request.session_id) || !text(request.cwd) || !isAbsolute(request.cwd) ||
      (codex && !text(request.turn_id))) {
    return fail('Missing hook identity or absolute working directory.');
  }
  // Kimi's user-level hooks fire in every project. Limit both directories to
  // the one explicitly selected checkout. Never trust a path from stdin alone.
  if (kimi) {
    const allowed = process.argv[3];
    if (!allowed || !isAbsolute(allowed)) return fail('Kimi requires an explicit project root.');
    const project = realpathSync(allowed);
    if (project !== realpathSync(process.cwd()) || project !== realpathSync(request.cwd)) return {};
    if (!start && typeof request.stop_hook_active !== 'boolean') {
      return fail('Kimi did not report the continuation state.');
    }
  }
  if (qwen && request.agent_id) return {};
  // Never send prompt text, model replies, or the transcript to the engine.
  // Gemini has no documented turn ID. Its retry prompt can differ from the
  // original, so do not derive an ID from the prompt or timestamp.
  const input = {
    hook_event_name: start ? 'UserPromptSubmit' : 'Stop',
    session_id: host + ':' + request.session_id,
    max_blocks: kimi ? 1 : 2,
    prompt_id: codex ? request.turn_id : qwen ? request.prompt_id : undefined,
    background_tasks: qwen && Array.isArray(request.background_tasks)
      ? request.background_tasks.map(t => ({type: t?.agent_type ? 'subagent' : 'other'})) : undefined,
    cwd: request.cwd,
    permission_mode: request.permission_mode,
    stop_hook_active: request.stop_hook_active === true
  };
  const env = {...process.env, CLAUDE_PROJECT_DIR: process.cwd()};
  const origin = gemini ? process.env.GEMINI_PROJECT_DIR : qwen ? process.env.QWEN_PROJECT_DIR : '';
  if (isAbsolute(origin || '')) env.CLAUDE_PROJECT_DIR = origin;
  const child = spawnSync(process.execPath, [engine], {
    input: JSON.stringify(input), encoding: 'utf8', env, windowsHide: true,
    timeout: start ? 27000 : 145000, maxBuffer: 64 * 1024
  });
  if (child.error || child.status !== 0) {
    return fail('VerifyLoop did not finish. Check Node.js and the engine path.');
  }
  const answer = JSON.parse(child.stdout);
  if (answer && typeof answer === 'object' && !Array.isArray(answer)) {
    if (!start && answer.decision === 'block' && text(answer.reason)) {
      return {decision: gemini ? 'deny' : 'block', reason: answer.reason};
    }
    if (answer.decision === undefined && text(answer.systemMessage)) {
      return {systemMessage: answer.systemMessage};
    }
    if (Object.keys(answer).length === 0) return {};
  }
  return fail('Unexpected VerifyLoop output. Review the installation.');
}

// Kimi supports a denial on the initial Stop only. It does not document
// systemMessage for Stop. Never issue a second continuation or invent a UI field.
function kimiOutput(request, answer) {
  if (answer.decision === 'block' && request.stop_hook_active === false) {
    return {hookSpecificOutput: {
      permissionDecision:'deny',
      permissionDecisionReason:answer.reason.replace('Retry 1/1.', 'Single Kimi retry.') +
        ' Run the check manually before reporting success. Kimi allows only one continuation.'
    }};
  }
  if (request.hook_event_name === 'UserPromptSubmit' && answer.systemMessage) {
    return {hookSpecificOutput:{additionalContext:answer.systemMessage}};
  }
  return {};
}

const host = process.argv[2];
try {
  const request = JSON.parse(readFileSync(0, 'utf8'));
  const answer = run(host, request);
  console.log(JSON.stringify(host === 'kimi' ? kimiOutput(request, answer) : answer));
} catch {
  if (host === 'kimi') {
    console.error('UNVERIFIED — Check the Kimi project path, hook input and installation.');
    process.exitCode = 1;
  } else {
    console.log(JSON.stringify(fail('Invalid hook input or engine response. Check the installation.')));
  }
}
