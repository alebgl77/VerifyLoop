import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const hook = fileURLToPath(new URL('../.claude/scripts/loop.mjs', import.meta.url));

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'claude loop '));
  t.after(() => rmSync(cwd, { recursive: true, force: true, maxRetries: 4 }));
  const env = { ...process.env, CLAUDE_PROJECT_DIR: cwd };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR']) delete env[k];
  const git = (...args) => execFileSync('git', args, { cwd, env, stdio: 'pipe' });
  const write = (path, data) => writeFileSync(join(cwd, path), data);
  const edit = data => write('app.js', data);
  const log = join(cwd, '.git', 'runs');
  const runs = () => existsSync(log) ? readFileSync(log, 'utf8').length : 0;
  const mode = value => write('.git/mode-test', value);
  git('init', '-q');
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'commit.gpgSign', 'false');
  write('package.json', JSON.stringify({ private: true, scripts: { 'verify:quick': 'node quick.mjs' } }));
  write('quick.mjs', `
    import { readFileSync, appendFileSync } from 'node:fs';
    appendFileSync('.git/runs', 'x');
    console.log('Child process stdout noise');
    const mode = readFileSync('.git/mode-test', 'utf8');
    if (mode === 'slow') await new Promise(r => setTimeout(r, 20000));
    if (mode === 'mutate') appendFileSync('app.js', '// unexpected edit');
    if (mode === 'fail') {
      console.error("No such file — simulated failure");
      process.exitCode = 1;
    }
  `);
  write('.gitignore', '/generated/\n/cache.tmp\n');
  mode('pass');
  edit('export default 0;');
  git('add', '.');
  git('commit', '-qm', 'Initial');
  function event(hook_event_name, session_id = 'alpha', stop_hook_active = false, extra = {}, vars = {}) {
    const input = JSON.stringify({ hook_event_name, session_id, stop_hook_active, cwd, ...extra });
    const r = spawnSync(process.execPath, [hook], { cwd, env: {...env,...vars}, input, encoding: 'utf8', timeout: 30000 });
    assert.ifError(r.error);
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  }
  return { git, write, edit, mode, runs, cwd, event,
    start: id => event('UserPromptSubmit', id),
    stop: (id, active) => event('Stop', id, active) };
}

function pass(result) {
  assert.equal(result.decision, undefined);
  assert.match(result.systemMessage, /PASS/);
}
function blocked(result) {
  assert.equal(result.decision, 'block');
  assert.ok(result.reason?.trim());
}
function unverified(result) {
  assert.equal(result.decision, undefined);
  assert.match(result.systemMessage, /UNVERIFIED/);
}

test('A read-only prompt skips npm with pre-existing changes and an ignored file', t => {
  const f = fixture(t);
  f.edit('before the prompt');
  f.write('draft.js', '// draft');
  f.start();
  f.write('cache.tmp', 'x');
  assert.deepEqual(f.stop(), {});
  assert.equal(f.runs(), 0);
});

test('A same-size edit to an already modified file triggers verification', t => {
  const f = fixture(t);
  f.edit('abc');
  f.start();
  f.edit('xyz');
  pass(f.stop());
  assert.equal(f.runs(), 1);
});

test('An untracked file with spaces and accents in its path triggers verification', t => {
  const f = fixture(t);
  f.start();
  f.write('café client.js', 'export default 2;');
  pass(f.stop());
  assert.equal(f.runs(), 1);
});

test('A staged deletion triggers verification', t => {
  const f = fixture(t);
  f.start();
  f.git('rm', '-q', 'app.js');
  pass(f.stop());
});

test('A commit during the turn triggers verification even when the working tree is clean', t => {
  const f = fixture(t);
  f.start();
  f.edit('export default 3;');
  f.git('commit', '-qam', 'Update');
  pass(f.stop());
});

test('Two sessions in the same repository maintain separate baselines', t => {
  const f = fixture(t);
  f.start('alpha');
  f.edit('export default 1;');
  f.start('beta');
  assert.deepEqual(f.stop('beta'), {});
  pass(f.stop('alpha'));
  assert.equal(f.runs(), 1);
});

test('A fix after a failed check passes on retry', t => {
  const f = fixture(t);
  f.mode('fail');
  f.start();
  f.edit('bug');
  blocked(f.stop());
  f.edit('fix');
  f.mode('pass');
  pass(f.stop('alpha', true));
  assert.equal(f.runs(), 2);
});

test('An unchanged failure skips the retry', t => {
  const f = fixture(t);
  f.mode('fail');
  f.start();
  f.edit('bug');
  blocked(f.stop());
  unverified(f.stop('alpha', true));
  assert.equal(f.runs(), 1);
  f.start();
  assert.deepEqual(f.stop(), {});
  assert.equal(f.runs(), 1);
});

test('Three failures trigger at most two blocks even when stop_hook_active is false', t => {
  const f = fixture(t);
  f.mode('fail');
  f.start();
  for (let n = 1; n <= 3; n++) {
    f.edit('attempt ' + n);
    const result = f.stop();
    if (n < 3) blocked(result);
    else unverified(result);
  }
  assert.equal(f.runs(), 3);
});

test('A check that edits source files cannot report a pass', t => {
  const f = fixture(t);
  f.mode('mutate');
  f.start();
  f.edit('change');
  const result = f.stop();
  if (result.decision === 'block') blocked(result);
  else unverified(result);
  assert.equal(f.runs(), 1);
});

test('Stop cannot verify a repository without a baseline', t => {
  const f = fixture(t);
  unverified(f.stop());
  assert.equal(f.runs(), 0);
});

test('A missing npm script leaves the change unverified', t => {
  const f = fixture(t);
  f.write('package.json', '{"private":true}');
  f.start();
  f.edit('change');
  unverified(f.stop());
  assert.equal(f.runs(), 0);
});

test('A later edit invalidates an earlier pass', t => {
  const f = fixture(t);
  f.start();
  f.edit('version 1');
  pass(f.stop());
  pass(f.stop());
  assert.equal(f.runs(), 1);
  f.edit('version 2');
  f.mode('fail');
  blocked(f.stop());
  assert.equal(f.runs(), 2);
});

test('Reverting an edit to the original content skips verification', t => {
  const f = fixture(t);
  f.start();
  f.edit('draft');
  f.edit('export default 0;');
  assert.deepEqual(f.stop(), {});
  assert.equal(f.runs(), 0);
});

test('An unstaged rename triggers verification', t => {
  const f = fixture(t);
  f.start();
  f.git('mv', 'app.js', 'renamed file.js');
  f.git('reset', '-q', 'HEAD', '--', 'app.js', 'renamed file.js');
  pass(f.stop());
});

function requireNoPass(result) {
  if (result.decision === 'block') blocked(result);
  else unverified(result);
  assert.doesNotMatch(result.systemMessage ?? '', /\bPASS\b/);
}

test('A partially staged file with different working content cannot earn a pass', t => {
  const f = fixture(t);
  f.start();
  f.edit('export default 1;');
  f.git('add', 'app.js');
  f.edit('export default 2;');
  requireNoPass(f.stop());
});

test('A staged file matching the working copy can pass', t => {
  const f = fixture(t);
  f.start();
  f.edit('export default 1;');
  f.git('add', 'app.js');
  pass(f.stop());
  assert.equal(f.runs(), 1);
});

test('Changes to an existing ignored cache file skip npm', t => {
  const f = fixture(t);
  f.write('cache.tmp', 'old');
  f.start();
  f.write('cache.tmp', 'new');
  assert.deepEqual(f.stop(), {});
  assert.equal(f.runs(), 0);
});

test('Reverting a commit restores the baseline tree and skips npm', t => {
  const f = fixture(t);
  f.start();
  f.edit('export default 42;');
  f.git('commit', '-qam', 'Temporary');
  f.git('revert', '--no-edit', 'HEAD');
  assert.deepEqual(f.stop(), {});
  assert.equal(f.runs(), 0);
});

test('A failure on B invalidates the cached pass when returning to A', t => {
  const f = fixture(t);
  f.start();
  f.edit('version A');
  pass(f.stop());
  f.mode('fail');
  f.edit('version B');
  blocked(f.stop());
  f.edit('version A');
  requireNoPass(f.stop('alpha', true));
  assert.equal(f.runs(), 3);
});

test('Deleting and recreating a file with different content triggers verification', t => {
  const f = fixture(t);
  f.start();
  rmSync(join(f.cwd, 'app.js'));
  f.edit('export default 4;');
  pass(f.stop());
  assert.equal(f.runs(), 1);
});

test('A new session or prompt resets the retry budget after the limit', t => {
  const f = fixture(t);
  f.mode('fail');
  f.start();
  for (let n = 1; n <= 3; n++) {
    f.edit('version ' + n);
    const result = f.stop('alpha', n > 1);
    if (n < 3) blocked(result);
    else unverified(result);
  }
  f.start('beta');
  f.edit('version 4');
  blocked(f.stop('beta'));
  f.start('alpha');
  f.mode('pass');
  f.edit('version 5');
  pass(f.stop('alpha'));
  assert.equal(f.runs(), 5);
});

test('A repository without HEAD at prompt submission remains unverified', t => {
  const f = fixture(t);
  f.git('checkout', '-q', '--orphan', 'no-history');
  f.start();
  f.edit('export default 12;');
  unverified(f.stop());
  assert.equal(f.runs(), 0);
});

test('A documentation-only edit triggers verification by default', t => {
  const f = fixture(t);
  f.write('README.md', '# Initial');
  f.git('add', 'README.md');
  f.git('commit', '-qm', 'Initial documentation');
  f.start();
  f.write('README.md', '# After the fix');
  pass(f.stop());
  assert.equal(f.runs(), 1);
});

test('A subagent response preserves pending changes from the parent', t => {
  const f=fixture(t);
  f.event('UserPromptSubmit','a',false,{prompt_id:'parent'});
  f.edit('parent');
  unverified(f.event('Stop','a',false,{prompt_id:'parent',background_tasks:[{type:'subagent'}]}));
  f.event('UserPromptSubmit','a',false,{prompt_id:'subagent-response'});
  unverified(f.event('Stop','a',false,{prompt_id:'parent'}));
  pass(f.event('Stop','a',false,{prompt_id:'subagent-response'}));
  assert.equal(f.runs(),1);
});

test('Duplicate submissions of the same prompt preserve the baseline', t => {
  const f=fixture(t);
  const a={prompt_id:'p'};
  f.event('UserPromptSubmit','a',false,a);
  f.edit('revision');
  f.event('UserPromptSubmit','a',false,a);
  pass(f.event('Stop','a',false,a));
});

test('A background shell server allows checks with a warning', t => {
  const f=fixture(t);
  f.start(); f.edit('revision');
  const result=f.event('Stop','alpha',false,{background_tasks:[{type:'shell'}]});
  pass(result);
  assert.match(result.systemMessage,/A background task is running/);
});

test('Plan mode skips npm after a change', t => {
  const f=fixture(t);
  f.start(); f.edit('plan');
  unverified(f.event('Stop','alpha',false,{permission_mode:'plan'}));
  assert.equal(f.runs(),0);
});

test('Changes to npm scripts require review', t => {
  const f=fixture(t);
  f.start();
  f.write('package.json',JSON.stringify({scripts:{'verify:quick':'node quick.mjs --other'}}));
  unverified(f.stop());
  assert.equal(f.runs(),0);
});

test('A timeout stops the loop without an automatic retry', t => {
  const f=fixture(t);
  f.start(); f.edit('slow'); f.mode('slow');
  const result=f.event('Stop','alpha',false,{},{VERIFY_QUICK_TIMEOUT_MS:'1000'});
  unverified(result);
  assert.match(result.systemMessage,/timed out/);
});

test('Switching to a worktree without a baseline cannot verify the original checkout', t => {
  const f=fixture(t);
  const other=join(f.cwd,'.git','other');
  f.git('worktree','add','-q','--detach',other);
  f.start(); f.edit('original');
  unverified(f.event('Stop','alpha',false,{cwd:other}));
  assert.equal(f.runs(),0);
});

test('The active worktree is checked even when CLAUDE_PROJECT_DIR stays fixed', t => {
  const f=fixture(t);
  const other=join(f.cwd,'.git','other');
  f.git('worktree','add','-q','--detach',other);
  writeFileSync(join(other,'quick.mjs'),"import {readFileSync} from 'node:fs';if(readFileSync('app.js','utf8')!=='in the worktree') process.exitCode=1;");
  f.event('UserPromptSubmit','alpha',false,{cwd:other});
  writeFileSync(join(other,'app.js'),'in the worktree');
  pass(f.event('Stop','alpha',false,{cwd:other}));
  assert.equal(f.runs(),0);
});

test('Inherited Git paths cannot redirect the hook or its npm command to another repository', t => {
  const active = fixture(t), other = fixture(t);
  const dir = join(other.cwd,'.git');
  const inherited = { GIT_DIR:dir, GIT_WORK_TREE:other.cwd, GIT_COMMON_DIR:dir,
    GIT_INDEX_FILE:join(dir,'index') };
  const send = event => active.event(event,'alpha',false,{},inherited);
  active.write('quick.mjs', `
    import { appendFileSync } from 'node:fs';
    appendFileSync('.git/runs','x');
    for (const key of ['GIT_DIR','GIT_WORK_TREE','GIT_COMMON_DIR','GIT_INDEX_FILE'])
      if (process.env[key] !== undefined) process.exitCode = 1;
  `);
  assert.deepEqual(send('UserPromptSubmit'),{});
  active.edit('active edit');
  other.edit('unrelated edit');
  const answer = send('Stop');
  assert.deepEqual([active.runs(),other.runs()],[1,0]);
  pass(answer);
  assert.equal(existsSync(join(dir,'claude-quick-check-v2')),false);
});

test('A different repository is rejected even with the same session ID', t => {
  const f=fixture(t),other=fixture(t);
  f.start(); f.edit('original');
  unverified(f.event('Stop','alpha',false,{cwd:other.cwd}));
  assert.equal(f.runs()+other.runs(),0);
});

test('A staged deletion followed by an untracked replacement remains unverified', t => {
  const f=fixture(t);
  f.start(); f.git('rm','-q','app.js'); f.edit('restored');
  unverified(f.stop());
});

test('A mutation during verification stops the loop immediately', t => {
  const f=fixture(t);
  f.start(); f.edit('write'); f.mode('mutate');
  unverified(f.stop()); unverified(f.stop());
  assert.equal(f.runs(),1);
});

test('The shipped settings run a failing then passing test from a path with spaces', t => {
  const f=fixture(t);
  const config=JSON.parse(readFileSync(new URL('../.claude/settings.json',import.meta.url),'utf8'));
  const {mkdirSync,copyFileSync}=process.getBuiltinModule('fs');
  mkdirSync(join(f.cwd,'.claude','scripts'),{recursive:true});
  copyFileSync(hook,join(f.cwd,'.claude','scripts','loop.mjs'));
  f.write('package.json',JSON.stringify({type:'module',scripts:{'verify:quick':'node --test math.test.mjs'}}));
  f.write('math.test.mjs',"import assert from 'node:assert/strict'; import sum from './app.js'; assert.equal(sum(2,3),5);");
  f.edit('export default (a,b)=>a+b;');
  function fire(name) {
    const cmd=config.hooks[name][0].hooks[0];
    assert.equal(cmd.type,'command');
    assert.equal(cmd.command,'node');
    const args=cmd.args.map(a=>a.replace('${CLAUDE_PROJECT_DIR}',f.cwd));
    const out=execFileSync(cmd.command,args,{cwd:f.cwd,env:{...process.env,CLAUDE_PROJECT_DIR:f.cwd},
      input:JSON.stringify({hook_event_name:name,session_id:'test-config',prompt_id:'p',cwd:f.cwd}),
      encoding:'utf8',timeout:10000});
    return JSON.parse(out);
  }
  fire('UserPromptSubmit');
  f.edit('export default (a,b)=>a-b;');
  const red=fire('Stop'); assert.equal(red.decision,'block',JSON.stringify(red));
  f.edit('export default (a,b)=>Number(a)+Number(b);');
  pass(fire('Stop'));
});
