import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,readFileSync,existsSync,rmSync,mkdirSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';

const cli = fileURLToPath(new URL('../verifyloop.mjs',import.meta.url));
function fixture(t) {
  const cwd=mkdtempSync(join(tmpdir(),'VerifyLoop target '));
  t.after(()=>rmSync(cwd,{recursive:true,force:true,maxRetries:4,retryDelay:100}));
  const env={...process.env};
  for (const k of ['GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_COMMON_DIR','VERIFY_QUICK_TIMEOUT_MS']) delete env[k];
  const path=name=>join(cwd,name);
  const read=name=>readFileSync(path(name),'utf8');
  const write=(name,value)=>writeFileSync(path(name),value);
  const git=(...args)=>execFileSync('git',args,{cwd,env,stdio:'pipe'});
  const run=(args,extra={})=>{
    const p=spawnSync(process.execPath,[cli,...args],{cwd,env:{...env,...extra},timeout:30000,encoding:'utf8'});
    assert.ifError(p.error);
    return {code:p.status,output:p.stdout+p.stderr};
  };
  git('init','-q');
  write('package.json',JSON.stringify({private:true,scripts:{'verify:quick':'node check.mjs'}}));
  write('check.mjs',"console.log('private child output'); console.error('hidden error detail');");
  git('add','.');
  git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','-c','commit.gpgSign=false','commit','-qm','Fixture');
  return {cwd,path,read,write,git,run};
}

test('doctor checks prerequisites without running the target script',t=>{
  const f=fixture(t);
  f.write('check.mjs',"import {writeFileSync} from 'node:fs'; writeFileSync('ran','true');");
  assert.equal(f.run(['doctor']).code,0);
  assert.equal(existsSync(f.path('ran')),false);
});

test('check runs from a separate project and reports escaped labels without logs',t=>{
  const f=fixture(t);
  const r=f.run(['check','--report','check.html','--agent','<script>unsafe</script>','--model','A & B']);
  assert.equal(r.code,0,r.output);
  const html=f.read('check.html');
  assert.match(html,/<h1>PASS<\/h1>/);
  assert.match(html,/&lt;script&gt;unsafe&lt;\/script&gt;/);
  assert.match(html,/A &amp; B/);
  assert.doesNotMatch(html+r.output,/private child output|hidden error detail|<script>/);
  assert.ok(!html.includes(f.cwd));
  assert.ok(html.includes('Initial HEAD</dt><dd>'+f.git('rev-parse','HEAD').toString().trim()+'</dd>'));
  assert.ok(html.includes('Baseline selection</dt><dd>Local HEAD'));
  assert.ok(html.includes('Check execution</dt><dd>Exited'));
});

test('check returns 1 on failure and includes the npm exit code in its report',t=>{
  const f=fixture(t);
  f.write('check.mjs','process.exitCode=7;');
  const r=f.run(['check','--report','failure.html']);
  assert.equal(r.code,1,r.output);
  assert.match(f.read('failure.html'),/<h1>FAIL<\/h1>/);
  assert.match(f.read('failure.html'),/npm exit code<\/dt><dd>7/);
});

test('check and doctor reject a missing verify:quick script',t=>{
  const f=fixture(t);
  f.write('package.json','{}');
  assert.equal(f.run(['doctor']).code,2);
  assert.equal(f.run(['check','--report','missing.html']).code,2);
  assert.match(f.read('missing.html'),/<h1>UNVERIFIED<\/h1>/);
});

test('a committed script change passes locally but stops before npm with a reviewed base',t=>{
  const f=fixture(t);
  const base=f.git('rev-parse','HEAD').toString().trim();
  f.write('package.json',JSON.stringify({private:true,scripts:{'verify:quick':'node --version'}}));
  f.git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','-c','commit.gpgSign=false','commit','-qam','Change script');
  const head=f.git('rev-parse','HEAD').toString().trim();
  assert.equal(f.run(['check']).code,0);
  const r=f.run(['check','--base',base,'--report','review.html']);
  assert.equal(r.code,2,r.output);
  const html=f.read('review.html');
  assert.ok(html.includes('Initial HEAD</dt><dd>'+head+'</dd>'));
  assert.ok(html.includes('Criteria baseline</dt><dd>'+base+'</dd>'));
  assert.ok(html.includes('Baseline selection</dt><dd>Caller (--base)'));
  assert.ok(html.includes('Check execution</dt><dd>Not attempted'));
  assert.doesNotMatch(html+r.output,/undefined|NaN/);
});

test('invalid baseline input stays out of the report',t=>{
  const f=fixture(t);
  const r=f.run(['check','--base','private-branch','--report','invalid.html']);
  assert.equal(r.code,2,r.output);
  const html=f.read('invalid.html');
  assert.ok(html.includes('No baseline was resolved.'));
  assert.ok(html.includes('Check execution</dt><dd>Not attempted'));
  assert.doesNotMatch(html,/private-branch/);
});

test('check refuses to overwrite an existing report',t=>{
  const f=fixture(t);
  f.write('old.html','original');
  assert.equal(f.run(['check','--report','old.html']).code,2);
  assert.equal(f.read('old.html'),'original');
});

test('a mutation during a successful command prevents a pass',t=>{
  const f=fixture(t);
  f.write('check.mjs',"import {writeFileSync} from 'node:fs'; writeFileSync('new.txt','mutation');");
  const r=f.run(['check','--report','mutation.html']);
  assert.equal(r.code,2,r.output);
  assert.match(r.output,/changed during/);
  const html=f.read('mutation.html');
  assert.ok(html.includes('Check execution</dt><dd>Exited'));
  assert.ok(html.includes('npm exit code</dt><dd>0'));
});

test('a partial staging mismatch prevents a pass',t=>{
  const f=fixture(t);
  f.write('item','staged');
  f.git('add','item');
  f.write('item','local');
  const r=f.run(['check']);
  assert.equal(r.code,2,r.output);
  assert.match(r.output,/partially staged/);
});

test('check enforces a shorter configured timeout',async t=>{
  const f=fixture(t);
  f.write('check.mjs', "import { writeFileSync } from 'node:fs'; writeFileSync('.git/check.pid',String(process.pid)); setTimeout(()=>{},20000);");
  const r=f.run(['check','--report','timeout.html'],{VERIFY_QUICK_TIMEOUT_MS:'1000'});
  assert.equal(r.code,2,r.output);
  assert.match(r.output,/timed out/);
  assert.ok(f.read('timeout.html').includes('Check execution</dt><dd>Attempted, no exit code'));
  // A slow npm startup can time out before the verification script starts.
  if (process.platform === 'win32' && existsSync(f.path('.git/check.pid'))) {
    const pid=Number(f.read('.git/check.pid'));
    // Terminating a Windows process tree is asynchronous. Require the same
    // ESRCH result within a bounded interval, even on a busy worker.
    const deadline = performance.now() + 1500;
    while (performance.now() < deadline) {
      try { process.kill(pid,0); }
      catch (error) { assert.equal(error.code,'ESRCH'); return; }
      await new Promise(resolve=>setTimeout(resolve,40));
    }
    assert.fail('The check process survived the timeout grace period.');
  }
});

test('demo exercises a real failing then passing test without changing the target',t=>{
  const f=fixture(t);
  const before=readdirSync(f.cwd);
  const r=f.run(['demo']);
  assert.equal(r.code,0,r.output);
  assert.match(r.output,/FAIL[\s\S]*PASS/);
  assert.deepEqual(readdirSync(f.cwd),before);
  assert.equal(f.git('status','--porcelain').length,0);
});

test('init previews by default, merges hooks on apply and is idempotent',t=>{
  const f=fixture(t);
  const file='.claude/settings.json';
  mkdirSync(f.path('.claude'));
  const first={hooks:[{type:'command',command:'existing'}]};
  const previous={permissions:{allow:['Read']},hooks:{Stop:[first]}};
  f.write(file,JSON.stringify(previous));
  assert.equal(f.run(['init']).code,0);
  assert.equal(f.read(file),JSON.stringify(previous));
  assert.equal(existsSync(f.path('.claude/scripts/loop.mjs')),false);
  const r=f.run(['init','--apply']);
  assert.equal(r.code,0,r.output);
  const after=f.read(file);
  const config=JSON.parse(after);
  assert.deepEqual(config.permissions,previous.permissions);
  assert.deepEqual(config.hooks.Stop[0],first);
  assert.equal(config.hooks.Stop.length,2);
  assert.equal(config.hooks.UserPromptSubmit.length,1);
  assert.ok(existsSync(f.path('.claude/skills/check-project/SKILL.md')));
  assert.ok(existsSync(f.path('.claude/scripts/loop.mjs')));
  assert.equal(f.run(['init','--apply']).code,0);
  assert.equal(f.read(file),after);
});

test('init preserves a conflicting local file and creates no other files',t=>{
  const f=fixture(t);
  mkdirSync(f.path('.claude/scripts'),{recursive:true});
  f.write('.claude/scripts/loop.mjs','local contents');
  assert.equal(f.run(['init','--apply']).code,2);
  assert.equal(f.read('.claude/scripts/loop.mjs'),'local contents');
  assert.equal(existsSync(f.path('.claude/settings.json')),false);
});

test('init refuses invalid JSON without partially installing a hook',t=>{
  const f=fixture(t);
  mkdirSync(f.path('.claude'));
  f.write('.claude/settings.json','{');
  assert.equal(f.run(['init','--apply']).code,2);
  assert.equal(f.read('.claude/settings.json'),'{');
  assert.equal(existsSync(f.path('.claude/scripts/loop.mjs')),false);
});

test('doctor rejects a nested directory even when it contains a package.json',t=>{
  const f=fixture(t);
  const sub=f.path('nested folder');
  mkdirSync(sub);
  writeFileSync(join(sub,'package.json'),f.read('package.json'));
  const r=spawnSync(process.execPath,[cli,'doctor'],{cwd:sub,encoding:'utf8',timeout:30000});
  assert.equal(r.status,2);
  assert.match(r.stderr,/repository root/);
});
