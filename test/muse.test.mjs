import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync,execFileSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,existsSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,delimiter} from 'node:path';
import {fileURLToPath} from 'node:url';
const script=fileURLToPath(new URL('../muse.mjs',import.meta.url));
function project(t) {
  const cwd=mkdtempSync(join(tmpdir(),'muse pairing '));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  const write=(p,c)=>writeFileSync(join(cwd,p),c,{mode:0o755});
  const git=(...args)=>execFileSync('git',args,{cwd,stdio:'pipe'});
  git('init','-q');
  write('package.json',JSON.stringify({scripts:{'verify:quick':'node check.mjs'}}));
  write('check.mjs',"import {writeFileSync} from 'node:fs';writeFileSync('.git/checked','yes');");
  write('task file.txt','Local fixture only');
  git('add','.');
  git('-c','user.name=VerifyLoop','-c','user.email=test@example.invalid','-c','commit.gpgSign=false','commit','-qm','fixture');
  const path=p=>join(cwd,p);
  const run=(...args)=>spawnSync(process.execPath,[script,'--prompt-file','task file.txt',...args],
    {cwd,encoding:'utf8',timeout:30000,env:{...process.env,PATH:cwd+delimiter+process.env.PATH}});
  return {path,write,run};
}
test('Muse preview does not invoke a provider or the project check',t=>{
  const f=project(t);const r=f.run();
  assert.equal(r.status,0,r.stderr); assert.match(r.stdout,/Preview only/);
  assert.ok(!existsSync(f.path('.git/checked')));
});
for (const stage of ['success','error','changed scripts']) {
  test('Muse process fixture / '+stage,{skip:process.platform==='win32'},t=>{
    const f=project(t);
    f.write('muse',`#!/usr/bin/env node
const {writeFileSync}=require('node:fs');
if(process.argv[2]!=='exec'||process.argv[3]!=='--prompt-file'||!process.argv[4].endsWith('task file.txt'))process.exit(3);
writeFileSync('.git/started','yes');
${stage==='error'?'process.exit(1)':stage==='success'?"writeFileSync('app.js','export default 1;')":"writeFileSync('package.json','{}')"}`);
    const r=f.run('--run','--report','.git/result.html','--model','Muse Wonder');
    assert.ok(existsSync(f.path('.git/started')),r.stderr);
    assert.equal(r.status,stage==='success'?0:2,r.stdout+r.stderr);
    assert.equal(existsSync(f.path('.git/checked')),stage==='success');
    if(stage==='success')assert.match(readFileSync(f.path('.git/result.html'),'utf8'),/Muse Wonder/);
  });
}
