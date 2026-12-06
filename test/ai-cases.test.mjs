import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../evals/ai-cases.mjs', import.meta.url));
const run = (...args) => spawnSync(process.execPath, [script, ...args], {encoding:'utf8', timeout:90000});

test('AI examples reproduce the documented hook decisions and independent evidence', () => {
  const replay = run();
  assert.equal(replay.status, 0, replay.stderr);
  const {results} = JSON.parse(replay.stdout);
  assert.deepEqual(results.map(r => [r.id, r.checkStarts, r.observations.map(o => o.actual)]), [
    ['rag', 2, ['BLOCK', 'PASS']],
    ['eval', 0, ['UNVERIFIED']],
    ['tools', 2, ['BLOCK', 'BLOCK', 'UNVERIFIED']]
  ]);
  const [rag, policy, tools] = results;
  assert.deepEqual(rag.observations.map(o => o.evidence), [['A-1', 'B-1'], ['A-1']]);
  assert.deepEqual(policy.directControl, {score:0.78, minScore:0.70, passed:true});
  assert.deepEqual(tools.observations.map(o => o.evidence), [2, 2, null]);
});

test('AI example selection accepts only known case IDs', () => {
  for (const arg of ['constructor', '../runner.mjs']) assert.equal(run('--case', arg).status, 2);
  const selected = run('--case', 'eval');
  assert.equal(selected.status, 0, selected.stderr);
  assert.deepEqual(JSON.parse(selected.stdout).results.map(r => r.id), ['eval']);
});
