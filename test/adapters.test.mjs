import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const adapter = fileURLToPath(new URL('../adapters.mjs', import.meta.url));
const directory = tmpdir();
const docs = readFileSync(new URL('../docs/ADAPTERS.md', import.meta.url), 'utf8');
const config = [...docs.matchAll(/\x60{3}json\s+([^\x60]+)\x60{3}/g)].map(m => JSON.parse(m[1]));
const hosts = {
  codex: ['UserPromptSubmit', 'Stop', 'block', 1],
  gemini: ['BeforeAgent', 'AfterAgent', 'deny', 1000],
  qwen: ['UserPromptSubmit', 'Stop', 'block', 1]
};

function project(t) {
  const cwd = mkdtempSync(join(directory, 'verifyloop test '));
  t.after(() => rmSync(cwd, {recursive:true, force:true}));
  const env = {...process.env, GEMINI_PROJECT_DIR:cwd, QWEN_PROJECT_DIR:cwd};
  for (const k of ['GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_COMMON_DIR']) delete env[k];
  const git = (...args) => execFileSync('git', args, {cwd, env, stdio:'pipe'});
  const write = (file, value) => writeFileSync(join(cwd,file), value);
  git('init','-q');
  write('package.json', JSON.stringify({private:true, scripts:{'verify:quick':'node check.mjs'}}));
  write('check.mjs', [
    "import { appendFileSync, readFileSync } from 'node:fs';",
    "appendFileSync('.git/check-count','x');",
    "console.log('Private test logs');",
    "if (readFileSync('app.txt','utf8').startsWith('bad')) process.exitCode = 1;"
  ].join('\n'));
  write('app.txt', 'initial');
  git('add', '.');
  git('-c','user.name=Test','-c','user.email=test@example.invalid','-c','commit.gpgSign=false','commit','-qm','initial');
  function send(host, stage, extra = {}, allowed = cwd) {
    const payload = {stop_hook_active:false, session_id:'example', cwd, hook_event_name:host === 'kimi' ? ['UserPromptSubmit','Stop'][stage] : hosts[host]?.[stage],
      prompt:'Private prompt', ...(host === 'codex' ? {turn_id:'turn-a'} : {}), ...extra};
    const child = spawnSync(process.execPath, [adapter, host, ...(host === 'kimi' ? [allowed] : [])], {
      cwd, env, input:JSON.stringify(payload), encoding:'utf8', timeout:30000
    });
    assert.ifError(child.error);
    assert.equal(child.status, 0, child.stderr);
    assert.equal(child.stderr, '');
    assert.doesNotMatch(child.stdout, /Private/);
    return JSON.parse(child.stdout);
  }
  const count = join(cwd,'.git/check-count');
  return {send, edit:s => write('app.txt',s),
    runs:() => existsSync(count) ? readFileSync(count,'utf8').length : 0};
}

for (const [i,[host,[start,stop,block,scale]]] of Object.entries(hosts).entries()) {
  test(host+' example is valid JSON with synchronous native events and time units', () => {
    const hooks = config[i].hooks;
    assert.deepEqual(Object.keys(hooks), [start, stop]);
    for (const [event, seconds] of [[start,30],[stop,150]]) {
      const handler = hooks[event][0].hooks[0];
      assert.equal(handler.type, 'command');
      assert.equal(handler.command, 'node "/absolute/path/to/VerifyLoop/adapters.mjs" '+host);
      assert.equal(handler.timeout, seconds*scale);
      assert.ok(!handler.async);
    }
  });

  test(host+' preserves a read-only baseline and runs a passing check after an edit', t => {
    const f = project(t);
    assert.deepEqual(f.send(host,0), {});
    assert.deepEqual(f.send(host,1), {});
    assert.equal(f.runs(),0);
    const next = host === 'codex' ? {turn_id:'turn-b'} : {};
    f.send(host,0,next);
    f.edit('new');
    assert.match(f.send(host,1,next).systemMessage, /^PASS/);
    assert.equal(f.runs(),1);
  });

  test(host+' translates the retry and stops when the agent makes no correction', t => {
    const f = project(t);
    f.send(host,0);
    f.edit('bad');
    const answer = f.send(host,1);
    assert.equal(answer.decision,block);
    assert.match(answer.reason,/Retry 1\/2/);
    const retry = f.send(host,1,{stop_hook_active:true});
    assert.equal(retry.decision,undefined);
    assert.match(retry.systemMessage,/UNVERIFIED/);
    assert.equal(f.runs(),1);
  });

  test(host+' preserves the failure budget even if the host resubmits the retry', t => {
    const f = project(t);
    for (let n=1; n<=3; n++) {
      const extra = host === 'codex' ? {turn_id:'id-'+n} : {timestamp:new Date().toISOString()};
      assert.deepEqual(f.send(host,0,extra),{});
      f.edit('bad '+n);
      const result = f.send(host,1,{...extra,stop_hook_active:n>1});
      if (n<3) assert.equal(result.decision,block);
      else {
        assert.equal(result.decision,undefined);
        assert.match(result.systemMessage,/UNVERIFIED/);
      }
    }
    assert.equal(f.runs(),3);
  });
}

test('Codex and Gemini sessions with the same ID cannot share a baseline', t => {
  const f = project(t);
  f.send('codex',0);
  f.edit('only codex changed');
  f.send('gemini',0);
  assert.deepEqual(f.send('gemini',1),{});
  assert.match(f.send('codex',1).systemMessage,/^PASS/);
  assert.equal(f.runs(),1);
});

test('a mismatched Codex turn and plan mode cannot execute npm', t => {
  const f = project(t);
  f.send('codex',0);
  f.edit('pending');
  assert.match(f.send('codex',1,{turn_id:'another'}).systemMessage,/UNVERIFIED/);
  assert.match(f.send('codex',1,{permission_mode:'plan'}).systemMessage,/UNVERIFIED/);
  assert.equal(f.runs(),0);
});

test('unknown events and incomplete identities never request continuation', t => {
  const f = project(t);
  for (const answer of [f.send('other',1),f.send('codex',1,{turn_id:''}),
    f.send('gemini',0,{hook_event_name:'AfterTool'}),f.send('gemini',1,{session_id:''})]) {
    assert.match(answer.systemMessage,/^UNVERIFIED/);
    assert.equal(answer.decision,undefined);
  }
  assert.equal(f.runs(),0);
});

test('Qwen repeated submissions do not reset the baseline, subagents are ignored', t => {
  const f = project(t);
  f.send('qwen',0,{prompt_id:'original'});
  f.edit('qwen');
  f.send('qwen',0,{prompt_id:'original'});
  f.send('qwen',0,{prompt_id:'child',agent_id:'subagent'});
  assert.match(f.send('qwen',1,{prompt_id:'original'}).systemMessage,/^PASS/);
  assert.equal(f.runs(),1);
});

test('Kimi uses a single structured denial and rechecks the continuation', t => {
  const f = project(t);
  assert.deepEqual(f.send('kimi',0),{});
  f.edit('bad');
  const result = f.send('kimi',1,{turn_id:'only-on-stop'});
  assert.equal(result.hookSpecificOutput.permissionDecision,'deny');
  assert.match(result.hookSpecificOutput.permissionDecisionReason,/Single Kimi retry/);
  f.edit('bad again');
  assert.deepEqual(f.send('kimi',1,{stop_hook_active:true,turn_id:'next-turn'}),{});
  assert.equal(f.runs(),2);
});

test('Kimi skips other projects and cannot run without an explicit root', t => {
  const f = project(t);
  assert.deepEqual(f.send('kimi',0,{},directory),{});
  f.edit('changed');
  assert.deepEqual(f.send('kimi',1,{},directory),{});
  assert.match(f.send('kimi',0,{},'').hookSpecificOutput.additionalContext,/UNVERIFIED/);
  assert.equal(f.runs(),0);
});

test('Kimi does not claim a native success notification', t => {
  const f = project(t);
  f.send('kimi',0);
  f.edit('ok');
  assert.deepEqual(f.send('kimi',1),{});
  assert.equal(f.runs(),1);
});
