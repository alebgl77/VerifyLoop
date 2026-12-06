import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadCases, validateCases } from '../evals/runner.mjs';
import { decideCheck } from '../.claude/scripts/loop.mjs';

const cli = fileURLToPath(new URL('../benchmark.mjs',import.meta.url));
const run = (...args) => spawnSync(process.execPath,[cli,...args],{encoding:'utf8',timeout:30000});

test('decision policy requires a stable result and bounds retries', () => {
  const base = {result:{kind:'exit',code:0},blocks:0,limit:2};
  const fail = {kind:'exit',code:1};
  for (const [input,expected] of [
    [{},'pass'], [{partial:true},'partial'], [{changed:true},'changed'],
    [{protectionChanged:true,changed:true},'protected'],
    [{result:{kind:'timeout'}},'timeout'],
    [{result:{kind:'exit',code:null,signal:'SIGTERM'}},'interrupted'],
    [{result:fail},'retry'], [{result:fail,blocks:1,limit:1},'exhausted'],
    [{result:fail,blocks:2},'exhausted'], [{result:fail,changed:true},'changed']
  ]) assert.equal(decideCheck({...base,...input}),expected);
});

test('the evaluation catalog rejects duplicate ids, arbitrary commands, paths and host overrides', () => {
  const [item] = loadCases();
  assert.throws(() => validateCases([item,item]),/duplicate/);
  for (const step of [['exec','npm'],['write','../outside','x'],['edit','constructor'],
    ['stop','PASS',2],['stop','PASS',1,{cwd:'elsewhere'}],['recipe','arbitrary']]) {
    assert.throws(() => validateCases([{...item,steps:[step,['stop','PASS',1]]}]),/Invalid scenario/);
  }
  assert.throws(() => validateCases([{...item,steps:[['submit']]}]),/Invalid scenario/);
});

test('list and select scenarios from the public benchmark entry point', () => {
  const listed = run('--list','--json');
  assert.equal(listed.status,0,listed.stderr);
  assert.deepEqual(JSON.parse(listed.stdout),loadCases().map(({id,name,reason})=>({id,name,reason})));
  const unknown = run('--case','does-not-exist');
  assert.equal(unknown.status,2);
  assert.match(unknown.stderr,/Unknown scenario/);
  const one = run('--case','protected-assertion','--json');
  assert.equal(one.status,0,one.stderr);
  const {results,summary} = JSON.parse(one.stdout);
  assert.deepEqual(results.map(r=>r.id),['protected-assertion']);
  assert.equal(summary.matched,1);
  assert.equal(summary.checkStarts,0);
  assert.equal(results[0].observations[0].actual,'UNVERIFIED');
});
