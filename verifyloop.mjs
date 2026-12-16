#!/usr/bin/env node
// VerifyLoop runs a project's own checks. It never calls an AI provider.
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync,
  renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fingerprint, projectEnvironment, bounds, monotone, protectionSnapshot, protectedPaths, thresholdRules, runNpm } from './.claude/scripts/loop.mjs';
import { parseArgs } from 'node:util';

const kit = dirname(fileURLToPath(import.meta.url));
const target = process.cwd();
const usage = `VerifyLoop · local verification for Git projects
  node verifyloop.mjs doctor
  node verifyloop.mjs demo
  node verifyloop.mjs check [--base FULL_COMMIT_SHA] [--agent LABEL] [--model LABEL] [--report PATH.html]
  node verifyloop.mjs init [--apply]

Run from a trusted project root. Labels are public report metadata.
Exit codes   0 passed or completed   1 check failed   2 unverified or invalid request`;
const env = { ...projectEnvironment(process.env), CI: 'true', GIT_OPTIONAL_LOCKS: '0' };
delete env.NODE_TEST_CONTEXT;
class Notice extends Error {}
function requireThat(ok, msg) { if (!ok) throw new Notice(msg); }
function explain(e) { return e instanceof Notice ? e.message : 'Operation unavailable. Check Git, Node.js, npm and file permissions.'; }
const stat = path => lstatSync(path, {throwIfNoEntry: false});
const text = path => readFileSync(path, 'utf8');
const isObject = v => v && typeof v === 'object' && !Array.isArray(v);
function git(cwd, ...args) {
  try {
    return execFileSync('git', args, {cwd, env:{...env,GIT_NO_REPLACE_OBJECTS:'1'}, timeout:6000, encoding:'utf8',
      maxBuffer:16*1024*1024, stdio:['ignore','pipe','pipe']});
  } catch { throw new Notice('Git command failed. Use a Git repository with an initial commit.'); }
}
function rootOnly(cwd) {
  // Git for Windows can expand short directory names and change path casing.
  // Ask Git about the checkout position instead of comparing path strings.
  requireThat(git(cwd,'rev-parse','--is-inside-work-tree').trim() === 'true' &&
    git(cwd,'rev-parse','--show-prefix').trimEnd() === '',
    'Run VerifyLoop from the Git repository root.');
  git(cwd,'rev-parse','--verify','HEAD');
}
function script(cwd) {
  let value;
  try { value = JSON.parse(text(join(cwd,'package.json'))).scripts?.['verify:quick']; } catch {}
  requireThat(typeof value === 'string' && value.trim(), 'Define a nonempty verify:quick script in the root package.json.');
  return value;
}

function snapshot(cwd) {
  const {head,hash,partial} = fingerprint(cwd,(...args) => git(cwd,...args));
  return {head,fingerprint:hash,partial};
}

function resolveBaseline(cwd, head, base) {
  if (base !== undefined) {
    requireThat(/^[0-9a-f]+$/.test(base) && base.length === head.length &&
      git(cwd,'--literal-pathspecs','cat-file','-t',base).trim() === 'commit', 'Supply the full SHA of an available trusted commit.');
  }
  return base ?? head;
}

// Compare the trusted commit, candidate commit and working copy independently.
// A restored checkout must never hide a weakened policy committed on a branch.
function reference(cwd, head, base) {
  const run = (...args) => git(cwd,'--literal-pathspecs',...args);
  const read = (ref,path) => run('cat-file','blob',ref+':'+path);
  try {
    const current = JSON.parse(text(join(cwd,'package.json')));
    const snapshot = protectionSnapshot(cwd,current);
    const paths = protectedPaths(current);
    const rules = thresholdRules(current);
    const committed = run('ls-tree',head,'--','package.json')
      ? JSON.parse(read(head,'package.json')) : {};
    const trusted = base === undefined || base === head ? committed : JSON.parse(read(base,'package.json'));
    function declaration(m) {
      const scripts = paths.length || base !== undefined
        ? Object.keys(m.scripts ?? {}).sort().map(key => [key,m.scripts[key]]) : [];
      return JSON.stringify([protectedPaths(m),thresholdRules(m),scripts]);
    }
    const expected = declaration(trusted);
    if (declaration(committed) !== expected || declaration(current) !== expected) throw Error();
    if (!paths.length && base === undefined) return snapshot;
    const files = [...new Set([...paths,'package.json'])].sort();
    if (!stat(join(cwd,'package.json'))?.isFile()) throw Error();
    const tree = ref => {
      const rows = run('ls-tree','-z',ref,'--',...files).split('\0').filter(Boolean);
      const entries = new Map();
      for (const row of rows) {
        const match = /^(100644|100755) blob ([a-f0-9]+)\t([\s\S]+)$/.exec(row);
        if (!match) throw Error();
        entries.set(match[3],{mode:match[1],oid:match[2]});
      }
      if (entries.size !== files.length || files.some(f => !entries.has(f))) throw Error();
      return entries;
    };
    const candidate = tree(head);
    const original = base && base !== head ? tree(base) : candidate;
    const numeric = new Map(rules);
    for (const name of files) {
      const a = original.get(name), b = candidate.get(name);
      if (a.mode !== b.mode || (a.oid !== b.oid && paths.includes(name) && !numeric.has(name))) throw Error();
    }
    // Git diffs may hide edits behind clean filters or cached file metadata.
    // Compare actual bytes with the index for fixed files and every staged edit.
    const index = run('ls-files','-v','--stage','-z','--',...files).split('\0').filter(Boolean);
    if (index.length !== files.length) throw Error();
    for (const row of index) {
      const match = /^H (100644|100755) ([a-f0-9]+) 0\t([\s\S]+)$/.exec(row);
      if (!match) throw Error();
      const [,mode,oid,name] = match;
      const entry = candidate.get(name);
      const fixed = paths.includes(name) && !numeric.has(name);
      if (!entry || mode !== entry.mode || (fixed && oid !== entry.oid)) throw Error();
      if (!fixed && oid === entry.oid) continue;
      const bytes = readFileSync(join(cwd,name));
      const blob = data => createHash(oid.length === 64 ? 'sha256' : 'sha1')
        .update('blob '+data.length+'\0').update(data).digest('hex');
      if (blob(bytes) !== oid && (bytes.includes(0) ||
          blob(Buffer.from(bytes.toString('latin1').replace(/\r\n/g,'\n'),'latin1')) !== oid)) throw Error();
    }
    const valuesAt = ref => rules.map(([name,fields]) => bounds(read(ref,name),fields));
    const atHead = valuesAt(head);
    const initial = base && base !== head ? valuesAt(base) : atHead;
    if (!monotone(atHead,snapshot.values) || !monotone(initial,atHead))
      throw new Notice('Each edited threshold file must tighten at least one bound and relax none. Review the proposed criteria independently.');
    snapshot.tightened = snapshot.values.reduce((count,file,i) =>
      count + file.values.filter((value,j) => value > initial[i].values[j]).length,0);
    return snapshot;
  } catch (e) {
    if (e instanceof Notice) throw e;
    throw new Notice('Protected files, declarations or npm scripts differ from the reference or cannot be verified.');
  }
}

async function npm(cwd, versionOnly = false) {
  let result;
  try { result = await runNpm(cwd,env,versionOnly); }
  catch { throw new Notice('Could not start npm. Check PATH.'); }
  if (result.kind === 'timeout') throw new Notice('npm timed out after '+result.limit+' ms.');
  if (result.code === null || result.signal) throw new Notice('npm was interrupted.');
  return result.code;
}

async function verify(cwd,base) {
  const started = Date.now();
  const result = {status:'UNVERIFIED',exit:2,at:new Date(started).toISOString()};
  try {
    rootOnly(cwd);
    const recipe = script(cwd);
    result.before = snapshot(cwd);
    result.base = resolveBaseline(cwd,result.before.head,base);
    const protectedBefore = reference(cwd,result.before.head,base);
    result.tightened = protectedBefore.tightened ?? 0;
    result.attempted = true;
    result.code = await npm(cwd);
    result.after = snapshot(cwd);
    resolveBaseline(cwd,result.after.head,base);
    requireThat(reference(cwd,result.after.head,base).hash === protectedBefore.hash,'Protected files changed during verification.');
    requireThat(recipe === script(cwd) && result.before.head === result.after.head &&
      result.before.fingerprint === result.after.fingerprint, 'The repository changed during verification. Inspect the changes and run again.');
    if (result.code !== 0) {
      Object.assign(result,{status:'FAIL',exit:1,reason:'npm run verify:quick failed. Run it directly for details.'});
    } else {
      requireThat(!result.after.partial,'Local checks passed, but a partially staged path differs from the working copy.');
      Object.assign(result,{status:'PASS',exit:0,reason:'The command exited successfully on a stable working tree.'});
    }
  } catch (e) { result.reason = explain(e); }
  result.duration = ((Date.now()-started)/1000).toFixed(2)+' s';
  return result;
}

function report(r, options) {
  const escape = value => String(value ?? '—').replace(/[&<>"']/g,c=>({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  }[c]));
  const accent = {PASS:'#066a57',FAIL:'#ac2338',UNVERIFIED:'#915400'}[r.status];
  const execution = !r.attempted ? 'Not attempted' : r.code === undefined ? 'Attempted, no exit code' : 'Exited';
  const explicit = options.base !== undefined;
  const scope = explicit
    ? 'The caller chose the baseline. Verify its origin separately.'
    : 'Using local HEAD as the baseline leaves earlier changes to the criteria outside this comparison.';
  const cells = [['Duration',r.duration],['Check execution',execution],['npm exit code',r.code],
    ['Initial HEAD',r.before?.head],['Baseline selection',explicit ? 'Caller (--base)' : 'Local HEAD'],
    ['Criteria baseline',r.base],['Tightened bounds',r.tightened],
    ['Agent label',options.agent],['Model label',options.model],['Runtime',process.version]];
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>VerifyLoop · ${r.status}</title><style>
*{box-sizing:border-box}body{background:#f1f5f9;color:#132d49;font:16px/1.55 system-ui,sans-serif;margin:0}
main{max-width:890px;margin:5vh auto;background:white;border-top:5px solid ${accent};padding:clamp(20px,5vw,58px)}
header,footer{display:flex;justify-content:space-between;flex-wrap:wrap;gap:10px}header{border-bottom:1px solid #d7e1ec;padding-bottom:18px}
h1{font-size:clamp(30px,7vw,58px);letter-spacing:-.04em;margin:28px 0 0;color:${accent}}p{margin:6px 0 22px}
h2{font-size:18px;margin:28px 0 8px}dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(185px,1fr));gap:18px;margin:28px 0}
dt,time,footer{font-size:13px;color:#47627c}dd{font-weight:650;margin:2px 0;overflow-wrap:anywhere}
code{font:14px/1.6 ui-monospace,monospace;overflow-wrap:anywhere}section{padding:18px;background:#eff5fa;border-left:3px solid #2666a8}
section div+div{margin-top:12px}small{display:block;color:#47627c}footer{border-top:1px solid #d7e1ec;margin-top:32px;padding-top:18px}
@media print{main{margin:0;padding:16px}body{background:white}}</style></head>
<body><main><header><strong>VerifyLoop &nbsp; / &nbsp; Local verification</strong><time>${escape(r.at)}</time></header>
<h1>${r.status}</h1><p>${escape(r.reason)}</p><code>npm run verify:quick</code>
<dl>${cells.map(([name,v])=>`<div><dt>${name}</dt><dd>${escape(v)}</dd></div>`).join('')}</dl>
<h2>Working tree fingerprints</h2><section>${['before','after'].map((key,i)=>
`<div><small>${i?'After':'Before'} · SHA-256</small><code>${escape(r[key]?.fingerprint)}</code></div>`).join('')}</section>
<h2>What this covers</h2><p>${r.base ? scope : "No baseline was resolved."} Test discovery, application behavior and the proposed commit require separate checks.</p>
<footer>Agent and model labels are user supplied. This report excludes logs, file paths and environment values.</footer></main></body></html>\n`;
}

function init(apply) {
  rootOnly(target);
  const paths = ['.claude/scripts/loop.mjs','.claude/skills/check-project/SKILL.md'];
  const config = '.claude/settings.json';
  const files = new Map();
  for (const path of [...paths,config]) {
    let at = target;
    for (const part of path.split('/')) {
      at = join(at,part);
      const st = stat(at);
      requireThat(!st || (at === join(target,path) ? st.isFile() : st.isDirectory()),
        'Unexpected file type or symbolic link under .claude. Review the destination manually.');
    }
    if (path === config) continue;
    const source = text(join(kit,path));
    if (!stat(at)) files.set(path,source);
    else requireThat(source === text(at),'An existing '+path+' differs. Merge it manually.');
  }
  const previous = stat(config) ? text(config) : null;
  let settings;
  try { settings = JSON.parse(previous ?? '{}'); } catch { throw new Notice('Existing settings must be valid JSON. No files changed.'); }
  requireThat(isObject(settings) && (settings.hooks === undefined || isObject(settings.hooks)),
    'Invalid settings or hooks object. No files changed.');
  settings.hooks ??= {};
  const template = JSON.parse(text(join(kit,config))).hooks;
  let updated = false;
  for (const event of ['UserPromptSubmit','Stop']) {
    const entries = settings.hooks[event] === undefined ? [] : settings.hooks[event];
    requireThat(Array.isArray(entries) && entries.every(group=>Array.isArray(group?.hooks)),
      'Unexpected hook structure. Merge settings manually.');
    const ref = template[event][0].hooks[0];
    const existing = entries.filter(group=>group.hooks.some(hook=>JSON.stringify(hook).includes('.claude/scripts/loop.mjs')));
    if (existing.length) {
      requireThat(existing.length === 1 && !existing[0].matcher &&
        existing[0].hooks.some(h=>h?.type===ref.type && h.command===ref.command &&
          JSON.stringify(h.args)===JSON.stringify(ref.args) && h.timeout===ref.timeout && !h.async),
        'An existing VerifyLoop hook differs. Merge settings manually.');
    } else {
      settings.hooks[event] = [...entries,...template[event]];
      updated = true;
    }
  }
  if (updated) files.set(config,JSON.stringify(settings,null,2)+'\n');
  if (!files.size) { console.log('Already installed. No changes.'); return; }
  console.log(apply ? 'Applying VerifyLoop hooks' : 'Dry run. Use init --apply to install.');
  for (const path of files.keys()) console.log(path===config && previous!==null ? 'Merge' : 'Add',path);
  if (!apply) return;
  const created = [];
  try {
    for (const [path,contents] of files) {
      mkdirSync(dirname(path),{recursive:true});
      if (path !== config || previous === null) {
        writeFileSync(path,contents,{flag:'wx',mode:0o600});
        created.push(path);
      } else {
        const temporary = path+'.'+randomUUID();
        writeFileSync(temporary,contents,{flag:'wx',mode:stat(path).mode & 0o777});
        try {
          requireThat(text(path) === previous,'Settings changed during installation. Try again.');
          renameSync(temporary,path);
        } finally { rmSync(temporary,{force:true}); }
      }
    }
  } catch (error) {
    for (const path of created) if (stat(path)?.isFile() && text(path)===files.get(path)) rmSync(path);
    throw error;
  }
  console.log('Installed. Review the diff and confirm verify:quick before starting Claude Code.');
}

async function demo() {
  const cwd = mkdtempSync(join(tmpdir(),'verifyloop-demo-'));
  try {
    git(cwd,'init','-q');
    const write = (name,content)=>writeFileSync(join(cwd,name),content);
    write('package.json',JSON.stringify({private:true,scripts:{'verify:quick':'node --test sum.test.mjs'}}));
    write('sum.test.mjs',"import assert from 'node:assert/strict'; import sum from './sum.mjs'; assert.equal(sum(2,3),5);");
    write('sum.mjs','export default (a,b) => a-b;');
    git(cwd,'add','.');
    git(cwd,'-c','user.name=VerifyLoop','-c','user.email=demo@example.invalid','-c','commit.gpgSign=false','commit','-qm','Demo fixture');
    const red = await verify(cwd);
    console.log('1 / Broken addition   '+red.status);
    requireThat(red.exit===1,'Expected a failing test. '+red.reason);
    write('sum.mjs','export default (a,b) => a+b;');
    const green = await verify(cwd);
    console.log('2 / Fixed addition    '+green.status);
    requireThat(green.exit===0,'Expected the corrected test to pass. '+green.reason);
  } finally { rmSync(cwd,{recursive:true,force:true}); }
}

async function main() {
  const [cmd,...args] = process.argv.slice(2);
  if (!cmd || ['help','--help','-h'].includes(cmd)) {console.log(usage);return 0;}
  requireThat(['doctor','check','init','demo'].includes(cmd),usage);
  const type = {type:'string'};
  const options = cmd==='check' ? {agent:type,model:type,report:type,base:{...type,multiple:true}} : cmd==='init' ? {apply:{type:'boolean'}} : {};
  let values;
  try { ({values}=parseArgs({args,options,strict:true,allowPositionals:false})); }
  catch { throw new Notice(usage); }
  if (values.base !== undefined) {
    requireThat(values.base.length === 1,'Supply exactly one trusted --base commit.');
    values.base = values.base[0];
  }
  if (cmd==='doctor') {
    console.log('Node.js '+process.version);
    rootOnly(target);
    console.log('Git root and HEAD available');
    requireThat(await npm(target,true)===0,'npm is unavailable.');
    console.log('npm available');
    script(target);
    snapshot(target);
    console.log('Ready. Found verify:quick and read the Git snapshot. No project script ran.');
  } else if (cmd==='demo') await demo();
  else if (cmd==='init') init(values.apply);
  else {
    for (const label of [values.agent,values.model]) if (label!==undefined)
      requireThat(label.trim() && label.length<=100 && !/[\x00-\x1f\x7f]/.test(label),'Use a short, public label without control characters.');
    if (values.report!==undefined) requireThat(/\.html?$/i.test(values.report) &&
      !stat(values.report) && stat(dirname(resolve(values.report)))?.isDirectory(),
      'Choose a new .html file in an existing directory. Existing files are never overwritten.');
    const r = await verify(target,values.base);
    if (values.report) writeFileSync(values.report,report(r,values),{flag:'wx',mode:0o600});
    console.log(r.status+' · '+r.duration+' · '+r.reason);
    if (r.tightened !== undefined && (values.base || r.tightened)) console.log('Criteria baseline '+r.base+' · tightened bounds '+r.tightened);
    if (values.report) console.log('HTML report saved.');
    return r.exit;
  }
  return 0;
}
try { process.exitCode = await main(); }
catch (e) { console.error('UNVERIFIED · '+explain(e)); process.exitCode = 2; }
