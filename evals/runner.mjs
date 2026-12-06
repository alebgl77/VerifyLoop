/** Exercise the shipped command hook in isolated Git repositories. No model calls. */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';

const config = JSON.parse(readFileSync(new URL('../.claude/settings.json', import.meta.url), 'utf8'));
const source = new URL('../.claude/scripts/loop.mjs', import.meta.url);
const initial = 'a + b';
const expressions = { initial, fix:'b + a', bug:'a - b', multiply:'a * b', divide:'a / b' };
const moduleText = expression => 'export default (a, b) => ' + expression + ';\n';
const manifest = (command = 'node check.mjs') =>
  JSON.stringify({ private: true, scripts: { 'verify:quick': command } });
const check = `
import { appendFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import add from './sum.mjs';
appendFileSync('.git/starts', 'x');
console.log('Output from the test must stay out of the hook protocol');
if (process.argv.includes('--mutate')) appendFileSync('sum.mjs', '// generated during verification');
for (const [a, b] of [[5, 2], [-1, 4], [0, 0]]) assert.equal(add(a, b), a + b);
`;

// Only these fixture operations can run. The JSON supplies neither source code
// nor shell commands, paths outside the fixture or arbitrary hook payloads.
const decisions = new Set(['SKIP','BLOCK','UNVERIFIED','PASS','CACHED']);
function validStep(step) {
  if (!Array.isArray(step)) return false;
  const [action, arg, value, extra] = step;
  switch (action) {
    case 'submit': case 'stage': case 'commit': case 'protect': case 'weaken':
      return step.length === 1;
    case 'edit': return step.length === 2 && typeof arg === 'string' && Object.hasOwn(expressions,arg);
    case 'write': return step.length === 3 && ['cache.tmp','new file.md'].includes(arg) && typeof value === 'string';
    case 'recipe': return step.length === 2 && ['mutate','changed'].includes(arg);
    case 'stop': return decisions.has(arg) && [0,1].includes(value) &&
      (step.length === 3 || (step.length === 4 && [
        '{"permission_mode":"plan"}', '{"background_tasks":[{"type":"subagent"}]}'
      ].includes(JSON.stringify(extra))));
    default: return false;
  }
}

export function validateCases(cases) {
  if (!Array.isArray(cases) || !cases.length) throw Error('Expected a nonempty scenario array.');
  const ids = new Set();
  for (const item of cases) {
    const {id,name,reason,steps} = item ?? {};
    if (typeof id !== 'string' || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id) || ids.has(id))
      throw Error('Invalid or duplicate scenario id: ' + id);
    ids.add(id);
    if (![name,reason].every(s => typeof s === 'string' && s.trim()) ||
        !Array.isArray(steps) || !steps.every(validStep) || !steps.some(step => step[0] === 'stop'))
      throw Error('Invalid scenario: ' + id);
  }
  return cases;
}

export function loadCases() {
  return validateCases(JSON.parse(readFileSync(new URL('./scenarios.json',import.meta.url),'utf8')));
}

function applyStep([action,arg,value,extra], f) {
  switch (action) {
    case 'submit': return f.start();
    case 'edit': return f.edit(expressions[arg]);
    case 'write': return f.write(arg,value);
    case 'stop': return f.stop(arg,value,extra);
    case 'stage': return f.git('add','sum.mjs');
    case 'commit': return f.git('commit','-qam','Update sum');
    case 'recipe': return f.write('package.json',manifest('node check.mjs --' + arg));
    case 'protect': return f.write('package.json',JSON.stringify({
      ...JSON.parse(manifest()), verifyloop:{protectedFiles:['check.mjs']}
    }));
    case 'weaken': return f.write('check.mjs',check.replace('assert.equal(add(a, b), a + b)','assert.ok(true)'));
    default: throw Error('Unknown fixture action');
  }
}

function classify(output) {
  if (!output || typeof output !== 'object' || Array.isArray(output)) return 'INVALID';
  if (!Object.keys(output).length) return 'SKIP';
  if (output.decision === 'block' && output.reason?.trim()) return 'BLOCK';
  if (output.decision !== undefined) return 'INVALID';
  if (/^Previous PASS\b/.test(output.systemMessage)) return 'CACHED';
  if (/^PASS\b/.test(output.systemMessage)) return 'PASS';
  if (/^UNVERIFIED\b/.test(output.systemMessage)) return 'UNVERIFIED';
  return 'INVALID';
}

function run({id,name,steps}) {
  const started = performance.now();
  const cwd = mkdtempSync(join(tmpdir(), 'verifyloop bench '));
  const env = { ...process.env, CLAUDE_PROJECT_DIR: cwd, npm_config_offline: 'true',
    npm_config_update_notifier: 'false', VERIFY_QUICK_TIMEOUT_MS: '15000' };
  for (const key of Object.keys(env)) if (/^GIT_/i.test(key)) delete env[key];
  const exec = (command, args, input) => execFileSync(command, args, {
    cwd, env, input, stdio: ['pipe', 'pipe', 'pipe'], encoding: 'utf8', timeout: 25000,
  });
  const git = (...args) => exec('git', args);
  const write = (file, text) => writeFileSync(join(cwd, file), text);
  const edit = expr => write('sum.mjs', moduleText(expr));
  const log = join(cwd, '.git', 'starts');
  const count = () => existsSync(log) ? readFileSync(log).length : 0;
  const observations = [];
  let hookMs = 0;
  function fire(event, extra = {}) {
    const handler = config.hooks[event][0].hooks[0];
    if (handler.type !== 'command' || handler.command !== 'node') throw Error('Expected a Node command hook');
    const args = handler.args.map(arg => arg.replace('${CLAUDE_PROJECT_DIR}', () => cwd));
    const input = JSON.stringify({ session_id: 'bench', prompt_id: 'prompt', cwd, hook_event_name: event,
      stop_hook_active: observations.some(o => o.actual === 'BLOCK'), ...extra });
    const before = performance.now();
    const output = exec(process.execPath, args, input);
    hookMs += performance.now() - before;
    return classify(JSON.parse(output));
  }
  function start() {
    if (fire('UserPromptSubmit') !== 'SKIP' || count() !== 0) throw Error('Unexpected submission result');
  }
  function stop(expected, expectedStarts, extra) {
    const before = count();
    const actual = fire('Stop', extra);
    const starts = count() - before;
    observations.push({ expected, actual, expectedStarts, starts, ok: actual === expected && starts === expectedStarts });
  }
  const result = { id, name, observations };
  try {
    mkdirSync(join(cwd, '.claude', 'scripts'), { recursive: true });
    copyFileSync(source, join(cwd, '.claude', 'scripts', 'loop.mjs'));
    git('init', '-q');
    git('config', 'user.name', 'VerifyLoop fixture');
    git('config', 'user.email', 'fixture@example.invalid');
    git('config', 'commit.gpgSign', 'false');
    git('config', 'core.hooksPath', '.git/disabled-hooks');
    write('package.json', manifest());
    write('.gitignore', '/cache.tmp\n');
    write('check.mjs', check);
    edit(initial);
    git('add', '-f', '.gitignore', 'package.json', 'sum.mjs', 'check.mjs', '.claude/scripts/loop.mjs');
    git('commit', '-qm', 'Initial');
    for (const step of steps) applyStep(step, { start, stop, git, edit, write });
    result.ok = observations.length > 0 && observations.every(o => o.ok);
  } catch (e) {
    result.ok = false;
    result.error = e.message.split('\n')[0];
  } finally {
    result.checkStarts = count();
    rmSync(cwd, { recursive: true, force: true, maxRetries: 3 });
  }
  return { ...result, hookMs: Math.round(hookMs), elapsedMs: Math.round(performance.now() - started) };
}

export function runCases(cases) {
  const startTime = performance.now();
  const results = validateCases(cases).map(run);
  const stops = results.flatMap(r => r.observations);
  const summary = {
    node: process.version, platform: process.platform, arch: process.arch,
    scenarios: results.length, matched: results.filter(r => r.ok).length, stops: stops.length,
    unexpectedPasses: stops.filter(o => ['PASS', 'CACHED'].includes(o.actual) && o.expected !== o.actual).length,
    checkStarts: results.reduce((sum, r) => sum + r.checkStarts, 0),
    elapsedMs: Math.round(performance.now() - startTime),
  };
  return {summary,results};
}
