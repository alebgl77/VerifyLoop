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


test('the guided trial explains live decisions and preserves the machine-readable default', () => {
  const trial = run('--brief');
  assert.equal(trial.status, 0, trial.stderr);
  assert.match(trial.stdout, /RAG isolation.*BLOCK -> PASS/);
  assert.match(trial.stdout, /Evaluation threshold.*UNVERIFIED/);
  assert.match(trial.stdout, /Tool retries.*BLOCK -> BLOCK -> UNVERIFIED/);
  assert.match(trial.stdout, /doctor/);
  assert.match(trial.stdout, /local-trial\.yml/);
  const selected = run('--brief', '--case', 'eval');
  assert.equal(selected.status, 0, selected.stderr);
  assert.match(selected.stdout, /Evaluation threshold.*UNVERIFIED/);
  assert.doesNotMatch(selected.stdout, /RAG isolation|Tool retries/);
  assert.equal(run('--brief', '--case', 'unknown').status, 2);
});

test('review exposes a lost invoice and checks the correction with identical inputs', () => {
  const trial = run('--review');
  assert.equal(trial.status, 0, trial.stderr);
  assert.deepEqual(trial.stdout.split(/\r?\n/).slice(1, 4), [
    'PASS | key: constant | expected: INV-42 | recorded: INV-42',
    'BLOCK | key: constant | expected: INV-42, INV-43 | recorded: INV-42',
    'PASS | key: per invoice | expected: INV-42, INV-43 | recorded: INV-42, INV-43'
  ]);
  assert.equal(run('--review', '--case', 'tools').status, 2);
  assert.equal(run('--brief', '--review').status, 2);
});
