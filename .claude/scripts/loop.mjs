// Node >= 22, Git, npm. Only stdout is the Claude Code hook protocol.
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync, lstatSync, readlinkSync, mkdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const origin = resolve(process.env.CLAUDE_PROJECT_DIR || process.cwd());
let root = origin;
const digest = text => sha().update(text).digest('hex');
const timeout = Math.min(90000, Math.max(100, Number(process.env.VERIFY_QUICK_TIMEOUT_MS) || 90000));
const sha = () => createHash('sha256');
const warn = msg => ({systemMessage: 'UNVERIFIED — ' + msg});
const git = (...args) => execFileSync('git', args, {
  cwd: root, timeout: 6000, maxBuffer: 16 * 1024 * 1024,
  stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8',
  env: {...process.env, GIT_OPTIONAL_LOCKS: '0'}
});

// HEAD tree plus content of every Git-visible deviation, even already dirty files.
function fingerprint() {
  const tree = git('rev-parse', '--verify', 'HEAD^{tree}').trim();
  const rows = git('status', '--porcelain=v2', '--no-renames', '--untracked-files=all',
    '--ignore-submodules=none', '-z').split('\0').filter(Boolean).sort();
  const h = sha().update(tree);
  let partial = false;
  const removed = new Set();
  for (const row of rows) {
    // v2 includes the index blob ID. Preserve spaces and newlines in paths.
    const match = /^1 (..) (?:[^ ]+ ){6}([\s\S]+)$/.exec(row);
    if (!match && !row.startsWith('? ')) throw Error('Git conflict or unexpected repository state.');
    if (match && !match[1].includes('.')) partial = true;
    const name = match ? match[2] : row.slice(2);
    if (match?.[1][0] === 'D') removed.add(name);
    if (!match && removed.has(name)) partial = true;
    if (name.includes('\uFFFD')) throw Error('A file name could not be decoded as UTF-8.');
    const path = join(root, name);
    const st = lstatSync(path, {throwIfNoEntry: false});
    h.update(JSON.stringify([row, st?.mode ?? null]));
    if (!st) continue;
    if (st.isSymbolicLink()) h.update(readlinkSync(path, {encoding: 'buffer'}));
    else if (st.isFile() && st.size <= 32 * 1024 * 1024)
      h.update(sha().update(readFileSync(path)).digest());
    else throw Error('Found a modified submodule, a special file, or a changed file larger than 32 MiB.');
  }
  return {hash:h.digest('hex'),partial};
}

function recipe() {
  try {
    const scripts = JSON.parse(readFileSync(join(root,'package.json'),'utf8')).scripts;
    if (typeof scripts?.['verify:quick'] !== 'string' || !scripts['verify:quick'].trim()) return null;
    return digest(JSON.stringify(Object.entries(scripts).sort(([a],[b]) => a.localeCompare(b))));
  } catch { return null; }
}

async function check() {
  const win = process.platform === 'win32';
  // A nested node --test can silently skip the suite under a parent runner.
  const env = {...process.env, CI:'true'};
  delete env.NODE_TEST_CONTEXT;
  const child = spawn(win ? 'cmd.exe' : 'npm',
    win ? ['/d','/s','/c','npm run verify:quick'] : ['run','verify:quick'], {
      cwd: root, detached: !win, windowsHide: true, stdio: ['ignore','pipe','pipe'],
      env
    });
  // Keep raw test data out of hook JSON and persistent state.
  child.stdout.resume();
  child.stderr.resume();
  return await new Promise((done, fail) => {
    const timer = setTimeout(() => {
      try {
        if (win) execFileSync('taskkill.exe', ['/PID',String(child.pid),'/T','/F'],
          {stdio:'ignore', timeout:3000});
        else process.kill(-child.pid, 'SIGKILL');
      } catch { try { child.kill('SIGKILL'); } catch {} }
      child.stdout.destroy();
      child.stderr.destroy();
      done('timed out after ' + timeout + ' ms');
    }, timeout);
    child.once('error', e => {clearTimeout(timer); fail(e);});
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      done(code === 0 ? '' : 'failed with ' + (signal || 'exit code ' + code));
    });
  });
}


async function main() {
  const input = JSON.parse(readFileSync(0,'utf8'));
  const {session_id:sid, hook_event_name:event, prompt_id:pid, cwd} = input;
  if (!sid || typeof sid !== 'string') return warn('Missing or invalid session ID.');
  if (!['UserPromptSubmit','Stop'].includes(event)) return {};
  if (!cwd || typeof cwd !== 'string') return warn('Missing working directory.');
  const prompt = typeof pid === 'string' && pid ? digest(pid) : null;
  const common = realpathSync(git('rev-parse','--path-format=absolute','--git-common-dir').trimEnd());
  root = realpathSync(git('-C',cwd,'rev-parse','--show-toplevel').trimEnd());
  if (common !== realpathSync(git('rev-parse','--path-format=absolute','--git-common-dir').trimEnd()))
    return warn('The working directory belongs to a different repository.');
  const dir = join(git('rev-parse','--absolute-git-dir').trimEnd(),'claude-quick-check-v2');
  mkdirSync(dir,{recursive:true,mode:0o700});
  const file = join(dir,digest(sid)+'.json');
  function save(state) {
    const tmp = file+'.'+randomUUID();
    writeFileSync(tmp,JSON.stringify(state),{mode:0o600,flag:'wx'});
    renameSync(tmp,file);
  }
  function read() {
    try { return JSON.parse(readFileSync(file,'utf8')); }
    catch (e) { if (e.code === 'ENOENT') return {}; throw e; }
  }
  const s = read();
  if (event === 'UserPromptSubmit') {
    // A subagent report can trigger another Submit before the parent's Stop.
    if (prompt && prompt === s.prompt && s.base) return {};
    const carry = !!s.base && !s.finished && !s.closed;
    const turn = randomUUID();
    save({invalid:true,turn,prompt});
    const base = carry ? s.base : fingerprint().hash;
    save({turn,prompt,base,recipe:carry ? s.recipe : recipe(),blocks:carry ? s.blocks : 0,
      failed:carry ? s.failed : null});
    return {};
  }
  if (!s.base || !s.turn || !Number.isInteger(s.blocks) || s.blocks < 0 || s.blocks > 2)
    return warn('No valid baseline for this worktree. Run the check manually.');
  if (s.prompt !== prompt) return warn('Another prompt is active or the prompt_id does not match.');
  if (s.running) return warn('A check is already running or was interrupted.');
  const background = input.background_tasks ?? [];
  if (background.some(t => ['subagent','teammate','workflow','cloud session'].includes(t.type)))
    return warn('An agent or workflow is still running. Resume verification when it finishes.');
  const note = background.length ? ' A background task is running. This result applies only to the current snapshot.' : '';
  if (s.closed) return warn('The verification loop has ended. Run the check manually.');
  const {hash:before,partial} = fingerprint();
  if (before === s.base) {
    save({...s,finished:true,passed:null});
    return {};
  }
  if (input.permission_mode === 'plan') return warn('Plan mode is active. No script ran.');
  if (before === s.failed) {
    save({...s,closed:true,passed:null});
    return warn('Files are unchanged since the last failure. Run npm run verify:quick manually.');
  }
  if (!s.recipe || recipe() !== s.recipe) {
    save({...s,closed:true,passed:null});
    return warn('The npm scripts are missing or have changed. Review package.json before running the check manually.');
  }
  if (s.passed === before) return {systemMessage:'Previous PASS — the working tree fingerprint is unchanged within this turn. Tests were not rerun.' + note};
  const started = Date.now();
  const run = randomUUID();
  save({...s,running:run,passed:null,finished:false});
  const failure = await check();
  const after = fingerprint().hash;
  const current = read();
  if (current.turn !== s.turn || current.running !== run)
    return warn('Another prompt or check superseded this run.');
  const next = {...s,passed:null,finished:false};
  const problem = after !== before ? 'Git state changed during verification' : failure;
  if (!problem && partial) {
    save({...next,finished:true});
    return warn('Local tests passed, but at least one staged file differs from the working copy. Verify the commit in CI.');
  }
  if (!problem) {
    save({...next,finished:true,passed:before,failed:null});
    return {systemMessage:'PASS — npm run verify:quick, exit code 0, ' +
      ((Date.now()-started)/1000).toFixed(1) + ' s, fingerprint ' + before.slice(0,12) +
      '. This result covers the working tree only. Verify the commit and the user flow separately.' + note};
  }
  const msg = 'npm run verify:quick — ' + problem + '.';
  if (s.blocks >= 2 || after !== before || failure.startsWith('timed out')) {
    save({...next,closed:true});
    return warn(msg + ' Run the check manually.');
  }
  save({...next,failed:before,blocks:s.blocks+1});
  return {decision:'block',reason:msg + ' Retry ' + (s.blocks+1) +
    '/2. Run npm run verify:quick for details if needed. Fix only the underlying issue within scope. ' +
    'Do not weaken checks to get a pass. If blocked, report UNVERIFIED, the cause, and the next step. ' +
    'The hook will skip automatic retries while the files remain unchanged.'};
}

try { console.log(JSON.stringify(await main())); }
catch (e) {
  const msg = e.constructor === Error && !e.code && !e.cmd && !e.stderr && !('status' in e)
    ? e.message : 'Verification unavailable. Check Git, the initial commit, Node.js, npm, package.json, and the hook configuration.';
  console.log(JSON.stringify(warn(msg)));
}
