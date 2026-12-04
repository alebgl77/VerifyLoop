import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const cli = fileURLToPath(new URL('../verifyloop.mjs', import.meta.url));
const {models} = JSON.parse(readFileSync(new URL('../models.json', import.meta.url), 'utf8'));
const guide = readFileSync(new URL('../docs/MODELS.md', import.meta.url), 'utf8');
assert.equal(models.length, 13);
assert.equal(new Set(models.map(m => m.model)).size, 13);

for (const {agent, model, provider, identifier, scope, source} of models) {
  test('local report preserves ' + agent + ' / ' + model, t => {
    const row = guide.split('\n').find(line => line.startsWith('| ' + model + ' | '));
    assert.ok(row && row.includes('[' + provider + ']') && row.includes('`' + identifier + '`') &&
      row.endsWith('| ' + scope + ' |'), 'Catalog entry must match the model guide');
    assert.ok(source.startsWith('https://') && guide.includes(source));

    const root = mkdtempSync(join(tmpdir(), 'VerifyLoop label '));
    t.after(() => rmSync(root, {recursive:true, force:true}));
    const cwd = join(root, 'target');
    mkdirSync(cwd);
    const env = {...process.env, npm_config_offline:'true'};
    for (const key of ['GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_COMMON_DIR','VERIFY_QUICK_TIMEOUT_MS'])
      delete env[key];
    const git = (...args) => execFileSync('git', args, {cwd, env, encoding:'utf8', stdio:'pipe'});
    git('init', '-q');
    writeFileSync(join(cwd, 'package.json'), JSON.stringify({
      private:true, scripts:{'verify:quick':'node check.mjs'}
    }));
    writeFileSync(join(cwd, 'check.mjs'),
      "import {writeFileSync} from 'node:fs'; writeFileSync('../proof.txt', 'ran');");
    git('add', '.');
    git('-c','user.name=Fixture','-c','user.email=test@example.invalid',
      '-c','commit.gpgSign=false','commit','-qm','Label test fixture');

    const report = join(root, 'local report.html');
    const result = spawnSync(process.execPath,
      [cli, 'check', '--agent', agent, '--model', model, '--report', report],
      {cwd, env, encoding:'utf8', timeout:30000});
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /^PASS\b/);
    assert.equal(readFileSync(join(root, 'proof.txt'), 'utf8'), 'ran');
    const html = readFileSync(report, 'utf8');
    assert.match(html, /<h1>PASS<\/h1>/);
    assert.ok(html.includes('<dt>Agent label</dt><dd>' + agent + '</dd>'));
    assert.ok(html.includes('<dt>Model label</dt><dd>' + model + '</dd>'));
    assert.match(html, /<dt>npm exit code<\/dt><dd>0<\/dd>/);
    assert.equal(git('status', '--porcelain'), '');
  });
}
