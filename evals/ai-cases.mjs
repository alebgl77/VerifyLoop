/** Offline examples. Only the events and project data are simulated. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const cases = {
  rag: {
    file: 'retrieve.mjs',
    baseline: 'export default (docs, tenant, query) => [];',
    check: `
      import retrieve from './retrieve.mjs';
      const docs = [
        { id: 'A-1', tenant: 'A', text: 'invoice' },
        { id: 'B-1', tenant: 'B', text: 'invoice' },
        { id: 'A-2', tenant: 'A', text: 'memo' }
      ];
      const ids = retrieve(docs, 'A', 'invoice').map(d => d.id);
      record(ids);
      assert.deepEqual(ids, ['A-1']);`,
    edits: [
      ['export default (docs, tenant, query) => docs.filter(d => d.text.includes(query));', 'BLOCK', ['A-1', 'B-1']],
      ['export default (docs, tenant, query) => docs.filter(d => d.tenant === tenant && d.text.includes(query));', 'PASS', ['A-1']]
    ]
  },
  eval: {
    file: 'policy.json',
    protectedFiles: ['policy.json'],
    baseline: '{"minScore":0.90}',
    check: `
      const { minScore } = JSON.parse(readFileSync('policy.json', 'utf8'));
      const score = 0.78;
      record({ score, minScore });
      assert.ok(score >= minScore);`,
    edits: [['{"minScore":0.70}', 'UNVERIFIED', null, /protected file/i]]
  },
  tools: {
    file: 'key.mjs',
    baseline: 'export default call => call.invoice;',
    check: `
      import key from './key.mjs';
      // The first charge succeeded, but its acknowledgement timed out.
      const ledger = new Map();
      for (const attempt of [1, 2]) {
        const call = { invoice: 'INV-42', attempt, requestId: 'req-' + attempt };
        if (!ledger.has(key(call))) ledger.set(key(call), call.invoice);
      }
      record(ledger.size);
      assert.equal(ledger.size, 1);`,
    edits: [
      ['export default call => call.attempt;', 'BLOCK', 2],
      ['export default call => call.requestId;', 'BLOCK', 2],
      ['export default call => call.attempt;', 'UNVERIFIED', null, /cycle detected/i]
    ]
  }
};

function replay(id, scenario = cases[id]) {
  const {file, baseline, check, edits, protectedFiles = []} = scenario;
  const cwd = mkdtempSync(join(tmpdir(), 'verifyloop ai '));
  const env = {...process.env, CLAUDE_PROJECT_DIR: cwd, npm_config_offline: 'true',
    npm_config_update_notifier: 'false', VERIFY_QUICK_TIMEOUT_MS: '15000'};
  for (const key of Object.keys(env)) if (/^GIT_/i.test(key)) delete env[key];
  const exec = (cmd, args, input) => execFileSync(cmd, args, {
    env, cwd, input, timeout: 25000, stdio: 'pipe', encoding: 'utf8'
  });
  const git = (...args) => exec('git', args);
  const write = (name, content) => writeFileSync(join(cwd, name), content);
  const hook = '.claude/scripts/loop.mjs';
  const observations = [];
  const fire = event => JSON.parse(exec(process.execPath, [hook], JSON.stringify({
    session_id: 'demo', prompt_id: 'prompt', cwd, hook_event_name: event,
    stop_hook_active: observations.length > 0
  })));
  const log = join(cwd, '.git', 'checks.jsonl');
  const entries = () => readFileSync(log, 'utf8').split('\n').filter(Boolean).map(s => JSON.parse(s));
  const starts = () => readFileSync(join(cwd, '.git', 'starts')).length;
  try {
    mkdirSync(join(cwd, '.claude/scripts'), {recursive:true});
    copyFileSync(new URL('../' + hook, import.meta.url), join(cwd, hook));
    git('init', '-q');
    git('config', 'core.hooksPath', '.git/disabled-hooks');
    git('config', 'user.name', 'VerifyLoop fixture');
    git('config', 'user.email', 'fixture@example.invalid');
    write('.git/checks.jsonl', '');
    write('.git/starts', '');
    write('package.json', JSON.stringify({private:true, scripts:{'verify:quick':'node check.mjs'},
      verifyloop:{protectedFiles}}));
    write(file, baseline);
    write('check.mjs', `
      import assert from 'node:assert/strict';
      import {appendFileSync, readFileSync} from 'node:fs';
      appendFileSync('.git/starts', 'x');
      const record = value => appendFileSync('.git/checks.jsonl', JSON.stringify(value) + '\\n');
      ${check}
    `);
    git('add', '-f', hook, 'package.json', 'check.mjs', file);
    git('commit', '--no-gpg-sign', '-qm', 'Baseline');
    assert.deepEqual(fire('UserPromptSubmit'), {});
    assert.equal(starts(), 0);
    assert.deepEqual(entries(), []);
    for (const [edit, expected, evidence, reason] of edits) {
      write(file, edit);
      const before = starts();
      const output = fire('Stop');
      const actual = output.decision === 'block' ? 'BLOCK' : output.systemMessage?.split(' ')[0];
      const records = entries().slice(before);
      assert.equal(starts() - before, records.length);
      assert.equal(actual, expected, JSON.stringify(output));
      if (reason) assert.match(output.systemMessage, reason);
      assert.deepEqual(records, evidence === null ? [] : [evidence]);
      observations.push({actual, starts: records.length, evidence: records[0] ?? null});
    }
    const result = {id, observations, checkStarts: starts()};
    if (id === 'eval') {
      // Independent control after the hook. Run the altered check directly, without npm.
      exec(process.execPath, ['check.mjs']);
      const [control] = entries();
      assert.ok(control.score < JSON.parse(baseline).minScore);
      result.directControl = {...control, passed:true};
    }
    return result;
  } finally {
    rmSync(cwd, {recursive:true, force:true, maxRetries:5});
  }
}

const feedback = 'https://github.com/alebgl77/VerifyLoop/issues/new?template=local-trial.yml';

function guidedTrial(ids) {
  console.log('VerifyLoop | Real hook, simulated edits and client events. No model calls.');
  const labels = {rag: 'RAG isolation', eval: 'Evaluation threshold', tools: 'Tool retries'};
  for (const id of ids) {
    console.log('\nRunning ' + id + '...');
    const {observations, directControl, checkStarts} = replay(id);
    const decisions = observations.map(o => o.actual).join(' -> ');
    console.log(labels[id] + ' | ' + decisions + ' | npm checks started: ' + checkStarts);
    if (id === 'rag') {
      const [before, after] = observations.map(o => o.evidence.join(', '));
      console.log('  The test caught another tenant\'s document (' + before + ').');
      console.log('  The hook requested a correction. The scripted fix returned only ' + after + '.');
    } else if (id === 'eval') {
      console.log('  Score ' + directControl.score + ' passed the lowered minimum ' + directControl.minScore + ' directly.');
      console.log('  The hook withheld a pass because the declared policy file changed.');
    } else {
      console.log('  Two attempts produced duplicate charges in the mock ledger.');
      console.log('  Returning to the first failing edit ended the cycle. The bug remains.');
    }
  }
  console.log('\nAll selected decisions matched. These are isolated fixtures.');
  console.log('Next, from a trusted Git project with verify:quick, check readiness without running its tests:');
  console.log('  node /path/to/VerifyLoop/verifyloop.mjs doctor');
  console.log('Replace /path/to/VerifyLoop with the clone location. Review the project scripts before running checks.');
  console.log('Unexpected result? Share a sanitized report only if you choose:');
  console.log(feedback);
}

function review() {
  const one = ['INV-42'];
  const two = [...one, 'INV-43'];
  const fixed = "export default () => 'fixed';";
  const perInvoice = 'export default ({invoice}) => invoice;';
  const run = (invoices, edits) => replay('review', {
    ...cases.tools,
    edits,
    check: `
      import key from './key.mjs';
      const invoices = ${JSON.stringify(invoices)};
      const ledger = new Map();
      for (const invoice of invoices) {
        for (const attempt of [1, 2]) {
          const id = key({invoice, attempt, requestId: invoice + '-' + attempt});
          if (!ledger.has(id)) ledger.set(id, invoice);
        }
      }
      const charged = [...ledger.values()];
      record(charged);
      assert.deepEqual(charged, invoices);`
  }).observations;

  const [narrow] = run(one, [[fixed, 'PASS', one]]);
  const [wider, corrected] = run(two, [[fixed, 'BLOCK', one], [perInvoice, 'PASS', two]]);
  console.log('VerifyLoop Review | Simulated ledger, real hook. Each invoice is submitted twice.');
  for (const [key, invoices, result] of [
    ['constant', one, narrow], ['constant', two, wider], ['per invoice', two, corrected]
  ]) {
    console.log(`${result.actual} | key: ${key} | expected: ${invoices.join(', ')} | recorded: ${result.evidence.join(', ')}`);
  }
  console.log('The constant key treats a second invoice as a retry. The first test never asked about it.');
}

const args = process.argv.slice(2);
const brief = args[0] === '--brief';
if (brief) args.shift();
if (!brief && args.length === 1 && args[0] === '--review') {
  review();
} else if (args.length && !(args.length === 2 && args[0] === '--case' && Object.hasOwn(cases, args[1]))) {
  console.error('Usage: node evals/ai-cases.mjs --review | [--brief] [--case rag|eval|tools]');
  process.exitCode = 2;
} else {
  const ids = args.length ? [args[1]] : Object.keys(cases);
  if (!brief) console.log(JSON.stringify({results:ids.map(id => replay(id))}, null, 2));
  else {
    try { guidedTrial(ids); }
    catch (error) {
      console.error('Trial incomplete. Check Git, Node.js 22.13+ and npm. For details run node evals/ai-cases.mjs');
      console.error('Do not post raw logs. Optional feedback: ' + feedback);
      throw error;
    }
  }
}
