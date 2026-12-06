#!/usr/bin/env node
// VerifyLoop runs a project's own checks. It never calls an AI provider.
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync,
  renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const kit = dirname(fileURLToPath(import.meta.url));
const target = process.cwd();
const usage = `VerifyLoop · local verification for Git projects
  node verifyloop.mjs doctor
  node verifyloop.mjs demo
  node verifyloop.mjs check [--agent LABEL] [--model LABEL] [--report PATH.html]
  node verifyloop.mjs init [--apply]

Run from a trusted project root. Labels are public report metadata.
Exit codes   0 passed or completed   1 check failed   2 unverified or invalid request`;
const env = { ...process.env, CI: 'true', GIT_OPTIONAL_LOCKS: '0' };
for (const k of ['NODE_TEST_CONTEXT','GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_COMMON_DIR']) delete env[k];
const win = process.platform === 'win32';
const timeout = Math.min(90000, Math.max(100, Number(env.VERIFY_QUICK_TIMEOUT_MS) || 90000));
class Notice extends Error {}
function requireThat(ok, msg) { if (!ok) throw new Notice(msg); }
function explain(e) { return e instanceof Notice ? e.message : 'Operation unavailable. Check Git, Node.js, npm and file permissions.'; }
const stat = path => lstatSync(path, {throwIfNoEntry: false});
const text = path => readFileSync(path, 'utf8');
const isObject = v => v && typeof v === 'object' && !Array.isArray(v);
function git(cwd, ...args) {
  try {
    return execFileSync('git', args, {cwd, env, timeout:6000, encoding:'utf8',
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

// Hash the committed tree plus Git-visible changes, including edits to dirty files.
function snapshot(cwd) {
  const head = git(cwd,'rev-parse','--verify','HEAD').trim();
  const hash = createHash('sha256').update(git(cwd,'rev-parse','HEAD^{tree}').trim());
  const rows = git(cwd,'status','--porcelain=v2','--no-renames','--untracked-files=all',
    '--ignore-submodules=none','-z').split('\0').filter(Boolean).sort();
  const removed = new Set();
  let partial = false;
  for (const row of rows) {
    const match = /^1 (..) (?:[^ ]+ ){6}([\s\S]+)$/.exec(row);
    requireThat(match || row.startsWith('? '), 'Resolve Git conflicts before verification.');
    const name = match ? match[2] : row.slice(2);
    requireThat(!name.includes('\uFFFD'), 'A file name could not be decoded as UTF-8.');
    if (match?.[1][0] === 'D') removed.add(name);
    if ((match && !match[1].includes('.')) || (!match && removed.has(name))) partial = true;
    const path = join(cwd,name);
    const info = stat(path);
    hash.update(JSON.stringify([row,info?.mode ?? null]));
    if (!info) continue;
    if (info.isSymbolicLink()) hash.update(readlinkSync(path,{encoding:'buffer'}));
    else {
      requireThat(info.isFile() && info.size <= 32*1024*1024,
        'Review modified submodules, special files or changes larger than 32 MiB manually.');
      hash.update(createHash('sha256').update(readFileSync(path)).digest());
    }
  }
  return {head, fingerprint:hash.digest('hex'),partial};
}

function stopTree(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  try {
    if (!win) return process.kill(-child.pid,'SIGKILL');
    const options = {stdio:'ignore',windowsHide:true,timeout:1500};
    try {
      execFileSync('taskkill.exe',['/PID',String(child.pid),'/T','/F'],options);
    } catch {
      // Some restricted Windows sessions deny taskkill. PowerShell 7 is optional.
      execFileSync('pwsh.exe',['-NoProfile','-NonInteractive','-Command',
        '[System.Diagnostics.Process]::GetProcessById('+child.pid+').Kill($true)'],{...options,timeout:4000});
    }
  } catch { try { child.kill('SIGKILL'); } catch {} }
}

function npm(cwd, versionOnly = false) {
  const args = versionOnly ? ['--version'] : ['run','verify:quick'];
  const child = spawn(win ? 'cmd.exe' : 'npm',win ? ['/d','/s','/c','npm '+args.join(' ')] : args,
    {cwd,env,stdio:'ignore',windowsHide:true,detached:!win});
  return new Promise((resolve,reject) => {
    const limit = versionOnly ? 6000 : timeout;
    let timedOut = false, grace;
    const expiry = new Notice('npm timed out after '+limit+' ms.');
    const timer = setTimeout(() => {
      timedOut = true;
      stopTree(child);
      // Allow close to release file handles, but never hang on an unkillable child.
      grace = setTimeout(()=>{child.unref(); reject(expiry);},1000);
    },limit);
    child.once('error',()=>{
      clearTimeout(timer);
      if (!timedOut) reject(new Notice('Could not start npm. Check PATH.'));
    });
    child.once('close',code=>{
      clearTimeout(timer);
      clearTimeout(grace);
      if (timedOut) reject(expiry);
      else if (code === null) reject(new Notice('npm was interrupted.'));
      else resolve(code);
    });
  });
}

async function verify(cwd) {
  const started = Date.now();
  const result = {status:'UNVERIFIED',exit:2,at:new Date(started).toISOString()};
  try {
    rootOnly(cwd);
    const recipe = script(cwd);
    result.before = snapshot(cwd);
    result.code = await npm(cwd);
    result.after = snapshot(cwd);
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
  const cells = [['Duration',r.duration],['npm exit code',r.code],['HEAD',r.before?.head.slice(0,12)],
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
<h2>What this covers</h2><p>This result describes one local command. Test discovery, application behavior and the proposed commit require separate checks.</p>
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
  const options = cmd==='check' ? {agent:type,model:type,report:type} : cmd==='init' ? {apply:{type:'boolean'}} : {};
  let values;
  try { ({values}=parseArgs({args,options,strict:true,allowPositionals:false})); }
  catch { throw new Notice(usage); }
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
    const r = await verify(target);
    if (values.report) writeFileSync(values.report,report(r,values),{flag:'wx',mode:0o600});
    console.log(r.status+' · '+r.duration+' · '+r.reason);
    if (values.report) console.log('HTML report saved.');
    return r.exit;
  }
  return 0;
}
try { process.exitCode = await main(); }
catch (e) { console.error('UNVERIFIED · '+explain(e)); process.exitCode = 2; }
