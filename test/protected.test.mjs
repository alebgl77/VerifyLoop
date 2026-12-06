import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const engine = fileURLToPath(new URL('../.claude/scripts/loop.mjs', import.meta.url));
const cli = fileURLToPath(new URL('../verifyloop.mjs', import.meta.url));
const witness = 'tests/sum test.mjs';
const original = "import assert from 'node:assert/strict'; import add from '../sum.mjs'; assert.equal(add(2, 3), 5);";
const weakened = "import assert from 'node:assert/strict'; assert.ok(true);";

function project(t, { ignored = false, path = witness, mutate = false } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'verifyloop witnesses '));
  t.after(() => rmSync(cwd, { recursive: true, force: true, maxRetries: 5 }));
  const env = { ...process.env, CLAUDE_PROJECT_DIR: cwd, npm_config_offline: 'true',
    npm_config_update_notifier: 'false', VERIFY_QUICK_TIMEOUT_MS: '15000' };
  for (const key of Object.keys(env)) if (/^GIT_/i.test(key)) delete env[key];
  const git = (...args) => execFileSync('git', args, { cwd, env, stdio: 'pipe', encoding: 'utf8' }).trim();
  const write = (name, value) => writeFileSync(join(cwd, name), value);
  const manifest = { private: true, scripts: { 'verify:quick': 'node check.mjs' } };
  const count = join(cwd, '.git', 'starts');
  const starts = () => existsSync(count) ? readFileSync(count).length : 0;
  git('init', '-q');
  git('config', 'core.hooksPath', '.git/disabled-hooks');
  git('config', 'core.autocrlf', 'false');
  mkdirSync(join(cwd, 'tests'));
  write('package.json', JSON.stringify({ ...manifest, verifyloop: { protectedFiles: [path] } }));
  write('sum.mjs', 'export default (a,b) => a+b;');
  write(witness, original);
  write('.gitignore', ignored ? '/' + witness + '\n' : '');
  write('check.mjs', [
    "import { appendFileSync } from 'node:fs';",
    "appendFileSync('.git/starts', 'x');",
    "await import('./tests/sum test.mjs');",
    mutate ? "appendFileSync('tests/sum test.mjs', '// modified');" : ''
  ].join('\n'));
  git('add', '-f', 'package.json', 'sum.mjs', 'check.mjs', '.gitignore');
  if (!ignored) git('add', '-f', witness);
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgSign=false',
    'commit', '-qm', 'initial');
  function run(args, input) {
    const child = spawnSync(process.execPath, args, { cwd, env, input, encoding: 'utf8', timeout: 30000 });
    assert.ifError(child.error);
    return child;
  }
  function hook(event) {
    const child = run([engine], JSON.stringify({ cwd, session_id: 'test', prompt_id: 'turn', hook_event_name: event }));
    assert.equal(child.status, 0, child.stderr);
    return JSON.parse(child.stdout);
  }
  function check(code) {
    const child = run([cli, 'check']);
    const output = child.stdout + child.stderr;
    assert.equal(child.status, code, output);
    assert.match(output, code === 0 ? /^PASS\b/ : /^UNVERIFIED\b/);
  }
  return {
    write, starts, check, submit: () => hook('UserPromptSubmit'), stop: () => hook('Stop'),
    removePolicy: () => write('package.json', JSON.stringify(manifest)),
    hideEdit: () => git('update-index', '--assume-unchanged', '--', witness),
    edit: () => write('sum.mjs', 'export default (a,b) => b+a;'),
    status: () => git('status', '--porcelain')
  };
}

test('unchanged protected test allows a valid edit in both entry points', t => {
  const f = project(t);
  assert.deepEqual(f.submit(), {});
  f.edit();
  assert.match(f.stop().systemMessage, /^PASS\b/);
  f.check(0);
  assert.equal(f.starts(), 2);
});

test('replacing the assertion or deleting its declaration cannot authorize a broken edit', t => {
  for (const remove of [false, true]) {
    const f = project(t);
    assert.deepEqual(f.submit(), {});
    f.write('sum.mjs', 'export default (a,b) => a-b;');
    if (remove) f.removePolicy();
    else f.write(witness, weakened);
    assert.match(f.stop().systemMessage, /^UNVERIFIED\b/);
    f.check(2);
    assert.equal(f.starts(), 0);
  }
});

test('an ignored witness changes without a Git diff and has no standalone HEAD reference', t => {
  const f = project(t, { ignored: true });
  assert.deepEqual(f.submit(), {});
  assert.equal(f.status(), '');
  f.write(witness, weakened);
  assert.equal(f.status(), '');
  assert.match(f.stop().systemMessage, /^UNVERIFIED\b/);
  f.check(2);
  assert.equal(f.starts(), 0);
});

test('assume-unchanged cannot hide a weakened tracked assertion from the CLI', t => {
  const f = project(t);
  f.hideEdit();
  f.write(witness, weakened);
  assert.equal(f.status(), '');
  f.check(2);
  assert.equal(f.starts(), 0);
});

test('changing an ignored witness invalidates a cached hook pass', t => {
  const f = project(t, { ignored: true });
  assert.deepEqual(f.submit(), {});
  f.edit();
  assert.match(f.stop().systemMessage, /^PASS\b/);
  f.write(witness, weakened);
  assert.match(f.stop().systemMessage, /^UNVERIFIED\b/);
  assert.equal(f.starts(), 1);
});

test('changing a protected test during successful npm execution invalidates the result', t => {
  const hook = project(t, { ignored: true, mutate: true });
  assert.deepEqual(hook.submit(), {});
  hook.edit();
  const before = hook.status();
  assert.match(hook.stop().systemMessage, /^UNVERIFIED\b/);
  assert.equal(hook.status(), before);
  assert.equal(hook.starts(), 1);
  const standalone = project(t, { mutate: true });
  standalone.check(2);
  assert.equal(standalone.starts(), 1);
});

test('parent path segments are rejected even when they resolve to an existing test', t => {
  const f = project(t, { path: 'tests/../' + witness });
  f.submit();
  f.edit();
  assert.match(f.stop().systemMessage, /^UNVERIFIED\b/);
  f.check(2);
  assert.equal(f.starts(), 0);
});
