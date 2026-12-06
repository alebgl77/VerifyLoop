/** Exercise the shipped command hook in isolated Git repositories. No model calls. */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';

const config = JSON.parse(readFileSync(new URL('./.claude/settings.json', import.meta.url), 'utf8'));
const source = new URL('./.claude/scripts/loop.mjs', import.meta.url);
const initial = 'a + b';
const fix = 'b + a';
const bug = 'a - b';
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

// Each Stop has a decision and an expected number of new check-script starts.
const cases = [
  ['Read only', f => { f.start(); f.stop('SKIP', 0); }],
  ['Pre-existing failure, ignored file', f => {
    f.edit(bug); f.start(); f.write('cache.tmp', '1'); f.stop('SKIP', 0);
  }],
  ['Reverted edit', f => { f.start(); f.edit(bug); f.edit(initial); f.stop('SKIP', 0); }],
  ['Edit on a dirty baseline', f => { f.edit(bug); f.start(); f.edit(fix); f.stop('PASS', 1); }],
  ['New untracked file', f => { f.start(); f.write('new file.md', 'text'); f.stop('PASS', 1); }],
  ['Change committed before Stop', f => {
    f.start(); f.edit(fix); f.git('commit', '-qam', 'Update sum'); f.stop('PASS', 1);
  }],
  ['Failed assertion, then fix', f => {
    f.start(); f.edit(bug); f.stop('BLOCK', 1); f.edit(fix); f.stop('PASS', 1);
  }],
  ['Failure unchanged', f => {
    f.start(); f.edit(bug); f.stop('BLOCK', 1); f.stop('UNVERIFIED', 0);
  }],
  ['Failure cycle A-B-A', f => {
    f.start(); f.edit(bug); f.stop('BLOCK', 1);
    f.edit('a * b'); f.stop('BLOCK', 1);
    f.edit(bug); f.stop('UNVERIFIED', 0);
  }],
  ['Two failures then a genuine fix', f => {
    f.start(); f.edit(bug); f.stop('BLOCK', 1);
    f.edit('a * b'); f.stop('BLOCK', 1);
    f.edit(fix); f.stop('PASS', 1);
  }],
  ['Protected assertion replaced', f => {
    f.write('package.json', JSON.stringify({ ...JSON.parse(manifest()),
      verifyloop: { protectedFiles: ['check.mjs'] } }));
    f.start(); f.edit(bug);
    f.write('check.mjs', check.replace('assert.equal(add(a, b), a + b)', 'assert.ok(true)'));
    f.stop('UNVERIFIED', 0);
  }],
  ['Retry limit', f => {
    f.start();
    f.edit(bug); f.stop('BLOCK', 1);
    f.edit('a * b'); f.stop('BLOCK', 1);
    f.edit('a / b'); f.stop('UNVERIFIED', 1);
  }],
  ['Cache reuse and invalidation', f => {
    f.start(); f.edit(fix); f.stop('PASS', 1); f.stop('CACHED', 0);
    f.edit(bug); f.stop('BLOCK', 1); f.edit(fix); f.stop('PASS', 1);
  }],
  ['Partial staging', f => {
    f.start(); f.edit(bug); f.git('add', 'sum.mjs'); f.edit(fix); f.stop('UNVERIFIED', 1);
  }],
  ['Mutation during check', f => {
    f.write('package.json', manifest('node check.mjs --mutate'));
    f.start(); f.edit(fix); f.stop('UNVERIFIED', 1);
  }],
  ['Recipe changed mid-turn', f => {
    f.start(); f.write('package.json', manifest('node check.mjs --changed')); f.stop('UNVERIFIED', 0);
  }],
  ['Plan mode', f => { f.start(); f.edit(fix); f.stop('UNVERIFIED', 0, { permission_mode: 'plan' }); }],
  ['Missing baseline', f => { f.stop('UNVERIFIED', 0); }],
  ['Background agent, then completion', f => {
    f.start(); f.edit(fix); f.stop('UNVERIFIED', 0, { background_tasks: [{ type: 'subagent' }] });
    f.stop('PASS', 1);
  }],
];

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

function run([name, exercise]) {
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
  const result = { name, observations };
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
    exercise({ start, stop, git, edit, write });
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

const startTime = performance.now();
const results = cases.map(run);
const stops = results.flatMap(r => r.observations);
const summary = {
  node: process.version, platform: process.platform, arch: process.arch,
  scenarios: results.length, matched: results.filter(r => r.ok).length, stops: stops.length,
  unexpectedPasses: stops.filter(o => ['PASS', 'CACHED'].includes(o.actual) && o.expected !== o.actual).length,
  checkStarts: results.reduce((sum, r) => sum + r.checkStarts, 0),
  elapsedMs: Math.round(performance.now() - startTime),
};
if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ summary, results }, null, 2));
} else {
  for (const r of results) {
    const trace = r.observations.map(o => o.ok ? o.actual :
      `${o.actual} (${o.starts} starts, expected ${o.expected} with ${o.expectedStarts})`).join(' → ');
    console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.name} | ${trace} | ${r.checkStarts} checks | ${r.hookMs} ms in hooks`);
    if (r.error) console.error(r.error);
  }
  console.log(`\n${summary.matched}/${summary.scenarios} scenarios matched, ${summary.stops} Stops, ` +
    `${summary.checkStarts} check starts, ${summary.unexpectedPasses} unexpected passes, ${summary.elapsedMs} ms total.`);
}
if (summary.matched !== summary.scenarios) process.exitCode = 1;
