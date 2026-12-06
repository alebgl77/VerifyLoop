import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const adapter = fileURLToPath(new URL('../adapters.mjs', import.meta.url));
const check = `
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
appendFileSync('.git/starts', 'x');
const value = readFileSync('app.txt', 'utf8');
if (value === 'commit') execFileSync('git', ['commit', '--allow-empty', '-qm', 'during check']);
if (value === 'bad-slow') await sleep(500);
if (value.startsWith('bad')) process.exitCode = 1;
`;

function project(t, host = 'codex') {
  const cwd = mkdtempSync(join(tmpdir(), 'verifyloop reliability '));
  t.after(() => rmSync(cwd, { recursive: true, force: true, maxRetries: 5 }));
  const env = { ...process.env, npm_config_offline: 'true', npm_config_update_notifier: 'false',
    VERIFY_QUICK_TIMEOUT_MS: '15000' };
  for (const key of Object.keys(env)) if (/^GIT_/i.test(key)) delete env[key];
  const git = (...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: 'pipe' }).trim();
  const write = (name, body) => writeFileSync(join(cwd, name), body);
  const edit = value => write('app.txt', value);
  const counter = join(cwd, '.git', 'starts');
  const starts = () => existsSync(counter) ? readFileSync(counter).length : 0;
  git('init', '-q');
  git('config', 'user.name', 'VerifyLoop fixture');
  git('config', 'user.email', 'fixture@example.invalid');
  git('config', 'commit.gpgSign', 'false');
  git('config', 'core.hooksPath', '.git/disabled-hooks');
  write('package.json', JSON.stringify({ private: true, scripts: { 'verify:quick': 'node check.mjs' } }));
  write('check.mjs', check);
  edit('initial');
  git('add', '-f', 'package.json', 'check.mjs', 'app.txt');
  git('commit', '-qm', 'initial');

  async function send(event, active = false) {
    const args = host === 'kimi' ? [adapter, host, cwd] : [adapter, host];
    const request = { session_id: 'test', cwd, hook_event_name: event, stop_hook_active: active };
    if (host === 'codex') request.turn_id = 'turn';
    const output = await new Promise((resolve, reject) => {
      const child = execFile(process.execPath, args, { cwd, env, timeout: 30000, windowsHide: true },
        (error, stdout) => error ? reject(error) : resolve(stdout));
      child.stdin.on('error', reject);
      child.stdin.end(JSON.stringify(request));
    });
    return JSON.parse(output);
  }
  return { git, edit, starts, submit: () => send('UserPromptSubmit'), stop: active => send('Stop', active) };
}

for (const [last, expected, count] of [['bad-A', /^UNVERIFIED\b/, 2], ['fixed', /^PASS\b/, 3]]) {
  test(`two failures followed by ${last} start exactly ${count} checks`, async t => {
    const f = project(t);
    assert.deepEqual(await f.submit(), {});
    f.edit('bad-A');
    assert.equal((await f.stop()).decision, 'block');
    f.edit('bad-B');
    const second = await f.stop(true);
    assert.equal(second.decision, 'block');
    assert.match(second.reason, /Two different states failed/);
    assert.equal(f.starts(), 2);
    f.edit(last);
    const result = await f.stop(true);
    assert.match(result.systemMessage, expected);
    if (last === 'bad-A') assert.match(result.systemMessage, /cycle detected/);
    assert.equal(f.starts(), count);
  });
}

test('two concurrent Codex Stops reserve one check and one correction', async t => {
  const f = project(t);
  assert.deepEqual(await f.submit(), {});
  f.edit('bad-slow');
  const answers = await Promise.all([f.stop(), f.stop()]);
  assert.equal(f.starts(), 1);
  assert.equal(answers.filter(a => a.decision === 'block').length, 1);
  assert.equal(answers.filter(a => /^UNVERIFIED\b/.test(a.systemMessage)).length, 1);
});

test('Kimi gets a fresh correction after a failed continuation and a new submit', async t => {
  const f = project(t, 'kimi');
  assert.deepEqual(await f.submit(), {});
  f.edit('bad-A');
  assert.equal((await f.stop()).hookSpecificOutput?.permissionDecision, 'deny');
  f.edit('bad-B');
  assert.deepEqual(await f.stop(true), {});
  assert.equal(f.starts(), 2);
  assert.deepEqual(await f.submit(), {});
  f.edit('bad-C');
  assert.equal((await f.stop()).hookSpecificOutput?.permissionDecision, 'deny');
  assert.equal(f.starts(), 3);
});

test('a new HEAD during the check invalidates a pass even with the same tree', async t => {
  const f = project(t);
  const head = f.git('rev-parse', 'HEAD');
  const tree = f.git('rev-parse', 'HEAD^{tree}');
  assert.deepEqual(await f.submit(), {});
  f.edit('commit');
  const answer = await f.stop();
  assert.equal(f.starts(), 1);
  assert.notEqual(f.git('rev-parse', 'HEAD'), head);
  assert.equal(f.git('rev-parse', 'HEAD^{tree}'), tree);
  assert.match(answer.systemMessage, /^UNVERIFIED\b/);
});
