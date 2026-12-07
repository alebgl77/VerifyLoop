import test from 'node:test';
import { bounds, monotone } from '../.claude/scripts/loop.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../verifyloop.mjs', import.meta.url));
const hook = fileURLToPath(new URL('../.claude/scripts/loop.mjs', import.meta.url));

test('all 29,282 comparisons on a tenths grid respect both directions and file boundaries', () => {
  const fields = [['minScore','min'],['maxError','max']];
  const states = [];
  for (let i=0; i<=10; i++) for (let j=0; j<=10; j++) {
    const file = bounds(JSON.stringify({minScore:i/10,maxError:j/10}),fields);
    states.push({i,j,file});
  }
  for (const a of states) for (const b of states) {
    assert.equal(monotone([a.file],[b.file]), b.i >= a.i && b.j <= a.j);
    assert.equal(monotone([a.file,b.file],[b.file,a.file]), a.i === b.i && a.j === b.j);
  }
});

function fixture(t, {ignored = false, mutate = false, mutateScript = false} = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'verifyloop governance '));
  t.after(() => rmSync(cwd, {recursive:true, force:true, maxRetries:5}));
  const env = {...process.env, CLAUDE_PROJECT_DIR:cwd, npm_config_offline:'true',
    npm_config_update_notifier:'false', VERIFY_QUICK_TIMEOUT_MS:'15000'};
  for (const key of Object.keys(env)) if (/^GIT_/i.test(key)) delete env[key];
  const git = (...args) => execFileSync('git', args, {cwd, env, encoding:'utf8', stdio:'pipe'}).trim();
  const write = (file, value) => writeFileSync(join(cwd, file), value);
  const policy = (minScore, maxError = 0.2) => write('policy.json', JSON.stringify({minScore, maxError}));
  const commit = () => {
    git('add', '-u');
    git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','--no-gpg-sign','-qm','Update');
    return git('rev-parse','HEAD');
  };
  const manifest = {private:true, scripts:{'verify:quick':'node test.mjs'}, verifyloop:{
    protectedFiles:['policy.json','test.mjs'],
    thresholds:{'policy.json':{minScore:'min', maxError:'max'}}
  }};
  git('init','-q');
  git('config','core.hooksPath','.git/disabled-hooks');
  git('config','core.autocrlf','false');
  write('.git/starts','');
  write('.gitignore', ignored ? '/policy.json\n' : '');
  write('package.json',JSON.stringify(manifest));
  write('score.mjs','export default 0.9;');
  write('test.mjs',`
    import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
    import score from './score.mjs';
    appendFileSync('.git/starts','x');
    const {minScore, maxError} = JSON.parse(readFileSync('policy.json','utf8'));
    if (score < minScore || 0.1 > maxError) process.exitCode = 1;
    if (${mutate}) writeFileSync('policy.json',JSON.stringify({minScore:0.89,maxError:0.15}));
    if (${mutateScript}) {
      const pkg = JSON.parse(readFileSync('package.json','utf8'));
      pkg.scripts['verify:quick'] = 'node test.mjs --skip';
      writeFileSync('package.json',JSON.stringify(pkg));
    }
  `);
  policy(0.8);
  git('add','-f','package.json','test.mjs','score.mjs','.gitignore');
  if (!ignored) git('add','-f','policy.json');
  const base = commit();
  function run(args, input) {
    const r = spawnSync(process.execPath, args, {cwd, env, input, encoding:'utf8', timeout:30000});
    assert.ifError(r.error);
    return r;
  }
  function event(hook_event_name) {
    const r = run([hook],JSON.stringify({hook_event_name,cwd,session_id:'gov',prompt_id:'turn'}));
    assert.equal(r.status,0,r.stderr);
    return JSON.parse(r.stdout);
  }
  function check(code, ...args) {
    const r = run([cli,'check',...args]);
    assert.equal(r.status,code,r.stdout + r.stderr);
    assert.match(r.stdout + r.stderr, [/^PASS\b/,/^FAIL\b/,/^UNVERIFIED\b/][code]);
  }
  return {base,git,commit,check,policy,write,manifest,
    read: file => readFileSync(join(cwd,file),'utf8'),
    submit: () => assert.deepEqual(event('UserPromptSubmit'),{}),
    stop: () => event('Stop'),
    starts: () => readFileSync(join(cwd,'.git','starts')).length};
}

test('tightening both bounds still requires a real passing check', t => {
  const f = fixture(t);
  f.submit();
  f.policy(0.9,0.1);
  assert.match(f.stop().systemMessage,/^PASS\b/);
  f.check(0);
  assert.equal(f.starts(),2);
  f.commit();
  f.check(0,'--base',f.base,'--report','criteria.html');
  const report = f.read('criteria.html');
  assert.ok(report.includes(f.base));
  assert.match(report,/Tightened bounds<\/dt>\s*<dd>2<\/dd>/);
  assert.equal(f.starts(),3);
});

test('a missed stricter bound produces BLOCK and FAIL until the implementation improves', t => {
  const f = fixture(t);
  f.submit();
  f.policy(0.95);
  assert.equal(f.stop().decision,'block');
  f.check(1);
  f.write('score.mjs','export default 0.96;');
  assert.match(f.stop().systemMessage,/^PASS\b/);
  assert.equal(f.starts(),3);
});

test('a retry cannot roll back the strongest observed bound even above the initial minimum', t => {
  const f = fixture(t);
  f.submit();
  f.policy(0.95);
  assert.equal(f.stop().decision,'block');
  f.policy(0.91);
  assert.match(f.stop().systemMessage,/^UNVERIFIED\b/);
  assert.equal(f.starts(),1);
});

for (const [name, change] of [
  ['one weaker bound despite a stricter minimum', f => f.policy(0.9,0.3)],
  ['formatting alone', f => f.write('policy.json','{ "minScore": 0.8, "maxError": 0.2 }')],
  ['a duplicate key', f => f.write('policy.json','{"minScore":0.7,"minScore":0.9,"maxError":0.2}')],
  ['a relaxation hidden by rounding', f => f.write('policy.json','{"minScore":0.79999999999999999,"maxError":0.1}')],
  ['an undeclared field', f => f.write('policy.json','{"minScore":0.9,"maxError":0.2,"skip":1}')],
  ['inverted direction', f => { f.manifest.verifyloop.thresholds['policy.json'].minScore = 'max'; }],
  ['a protected assertion replaced by a no-op', f => f.write('test.mjs',"import { appendFileSync } from 'node:fs'; appendFileSync('.git/starts','x');")],
  ['a changed npm script', f => { f.manifest.scripts['verify:quick'] = 'node test.mjs --skip'; }]
]) test(name + ' is unverified before npm starts', t => {
  const f = fixture(t);
  f.submit();
  f.policy(0.85);
  change(f);
  f.write('package.json',JSON.stringify(f.manifest));
  assert.match(f.stop().systemMessage,/^UNVERIFIED\b/);
  f.check(2);
  assert.equal(f.starts(),0);
});

test('an ignored threshold change cannot reuse a cached pass', t => {
  const f = fixture(t,{ignored:true});
  f.submit();
  f.write('src.mjs','export default 1;');
  assert.match(f.stop().systemMessage,/^PASS\b/);
  f.policy(0.95);
  assert.equal(f.stop().decision,'block');
  assert.equal(f.starts(),2);
});

test('tightening during verification invalidates the result', t => {
  const f = fixture(t,{mutate:true});
  f.submit();
  f.policy(0.85);
  assert.match(f.stop().systemMessage,/^UNVERIFIED\b/);
  assert.equal(f.starts(),1);
  f.policy(0.85);
  f.check(2);
  assert.equal(f.starts(),2);
});

test('Stop detects an npm script rewritten mid-run even when Git assumes no changes', t => {
  const f = fixture(t,{mutateScript:true});
  f.git('update-index','--assume-unchanged','package.json');
  f.submit();
  f.policy(0.85);
  assert.match(f.stop().systemMessage,/^UNVERIFIED\b/);
  assert.equal(f.starts(),1);
  assert.equal(f.git('diff','--','package.json'),'');
});

for (const [name, change] of [
  ['rewriting the npm script', pkg => { pkg.scripts['verify:quick'] = 'node test.mjs --skip'; }],
  ['removing the declarations', pkg => { delete pkg.verifyloop; }]
]) test('a pinned base detects a commit ' + name, t => {
  const f = fixture(t);
  change(f.manifest);
  f.write('package.json',JSON.stringify(f.manifest));
  f.commit();
  f.check(2,'--base',f.base);
  assert.equal(f.starts(),0);
});

test('a pinned base detects committed relaxation even with a restored worktree or Git replacement', t => {
  const f = fixture(t);
  f.policy(0.7);
  const weak = f.commit();
  f.check(2,'--base',f.base);
  f.policy(0.8);
  f.check(2,'--base',f.base);
  f.policy(0.7);
  f.git('replace',f.base,weak);
  f.check(2,'--base',f.base);
  assert.equal(f.starts(),0);
});

test('a staged relaxation cannot be masked by a stronger working copy', t => {
  const f = fixture(t);
  f.policy(0.7);
  f.git('add','policy.json');
  f.policy(0.85);
  f.check(2,'--base',f.base);
  assert.equal(f.starts(),0);
});

test('an explicit base must be a full, available Git commit ID', t => {
  const f = fixture(t);
  for (const invalid of ['', 'HEAD', f.base.slice(0,12), 'f'.repeat(f.base.length), f.git('rev-parse','HEAD^{tree}')])
    f.check(2,'--base',invalid);
  f.check(2,'--base',f.base,'--base',f.base);
  assert.equal(f.starts(),0);
});

test('a Git clean filter cannot disguise a replacement of the evaluator', t => {
  const f = fixture(t);
  f.write('test.mjs','const expected = "$Id$";');
  const base = f.commit();
  f.write('.git/info/attributes','test.mjs ident\n');
  f.write('test.mjs','const expected = "$Id: altered $";');
  assert.equal(f.git('hash-object','--path=test.mjs','test.mjs'), f.git('rev-parse','HEAD:test.mjs'));
  assert.equal(f.git('diff','HEAD','--','test.mjs'),'');
  f.check(2,'--base',base);
});
