// Node >= 22, Git, npm. Only stdout is the Claude Code hook protocol.
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync, lstatSync, readlinkSync, mkdirSync, realpathSync, renameSync, rmdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const origin = resolve(process.env.CLAUDE_PROJECT_DIR || process.cwd());
let root = origin;
const digest = text => sha().update(text).digest('hex');
const timeout = Math.min(90000, Math.max(100, Number(process.env.VERIFY_QUICK_TIMEOUT_MS) || 90000));
const sha = () => createHash('sha256');
const warn = msg => ({systemMessage: 'UNVERIFIED — ' + msg});
// A parent Git command may export paths for an unrelated checkout. Resolve
// the repository from the validated working directory in both Git and npm.
export function projectEnvironment(source) {
  const env = {...source};
  for (const key of Object.keys(env)) {
    if (/^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE)$/i.test(key)) delete env[key];
  }
  return env;
}
const projectEnv = projectEnvironment(process.env);
const git = (...args) => execFileSync('git', args, {
  cwd: root, timeout: 6000, maxBuffer: 16 * 1024 * 1024,
  stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8',
  env: {...projectEnv, GIT_OPTIONAL_LOCKS: '0', GIT_NO_REPLACE_OBJECTS:'1'}
});

// HEAD tree plus content of every Git-visible deviation, even already dirty files.
export function fingerprint(cwd = root, runGit = git) {
  const [head,tree] = runGit('rev-parse', 'HEAD', 'HEAD^{tree}').trim().split(/\r?\n/);
  if (!head || !tree) throw Error('Missing commit or tree.');
  const rows = runGit('status', '--porcelain=v2', '--no-renames', '--untracked-files=all',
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
    const path = join(cwd, name);
    const st = lstatSync(path, {throwIfNoEntry: false});
    h.update(JSON.stringify([row, st?.mode ?? null]));
    if (!st) continue;
    if (st.isSymbolicLink()) h.update(readlinkSync(path, {encoding: 'buffer'}));
    else if (st.isFile() && st.size <= 32 * 1024 * 1024)
      h.update(sha().update(readFileSync(path)).digest());
    else throw Error('Found a modified submodule, a special file, or a changed file larger than 32 MiB.');
  }
  return {hash:h.digest('hex'),partial,head};
}

export function protectedPaths(manifest) {
  const list = manifest.verifyloop?.protectedFiles;
  if (list === undefined) return [];
  if (!Array.isArray(list) || list.some(name => typeof name !== 'string' ||
      /[\\:\0*?]/.test(name) || name.split('/').some(part =>
        !part || part === '.' || part === '..' || /^\.git$/i.test(part) || /[. ]$/.test(part))))
    throw Error('Invalid verifyloop.protectedFiles. Use exact project-relative file paths.');
  return [...new Set(list)].sort();
}

// Only explicitly declared, flat numeric policies can change automatically.
// Convert every bound to "larger is stricter" so no gain can offset a loss.
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export function thresholdRules(manifest) {
  const paths = protectedPaths(manifest);
  const rules = manifest.verifyloop?.thresholds;
  if (rules === undefined) return [];
  if (!object(rules)) throw Error('Invalid verifyloop.thresholds.');
  return Object.keys(rules).sort().map(name => {
    const fields = rules[name];
    if (!paths.includes(name) || !object(fields) || !Object.keys(fields).length)
      throw Error('Threshold files must be declared in protectedFiles with explicit bounds.');
    return [name, Object.keys(fields).sort().map(key => {
      if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(key) || !['min','max'].includes(fields[key]))
        throw Error('Invalid threshold key or direction.');
      return [key, fields[key]];
    })];
  });
}

export function bounds(source, fields) {
  // No nested values, escaped names, duplicate keys or rounded decimals.
  const invalid = () => { throw Error('Expected exactly the declared numeric threshold fields.'); };
  if (source.length > 65536 || source.includes('\\') || source.split(':').length !== fields.length + 1) invalid();
  const data = JSON.parse(source, (key, value, context) => {
    if (typeof value === 'number') {
      const token = context.source;
      if (token.length > 32 || !/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(token) ||
          Math.abs(value) > Number.MAX_SAFE_INTEGER ||
          String(value) !== token.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')) invalid();
    }
    return value;
  });
  if (!object(data) || Object.keys(data).length !== fields.length) invalid();
  const values = fields.map(([key, direction]) => {
    if (!Object.hasOwn(data,key) || !Number.isFinite(data[key])) invalid();
    return direction === 'min' ? data[key] : -data[key];
  });
  return {values,hash:digest(source.replace(/\r\n/g,'\n'))};
}

export function monotone(previous, next) {
  return Array.isArray(previous) && previous.length === next.length &&
    previous.every((file,i) => {
      const current = next[i];
      return Array.isArray(file?.values) && file.values.length === current.values.length &&
        file.values.every((v,j) => Number.isFinite(v) && current.values[j] >= v) &&
        (file.hash === current.hash || file.values.some((v,j) => current.values[j] > v));
    });
}

function protectedBytes(cwd, name) {
  let file = cwd, info;
  for (const part of name.split('/')) {
    file = join(file,part);
    info = lstatSync(file,{throwIfNoEntry:false});
    if (!info || info.isSymbolicLink()) throw Error('A protected file is missing or linked.');
  }
  if (!info.isFile() || info.size > 32 * 1024 * 1024)
    throw Error('Protected files must be regular files up to 32 MiB each.');
  return readFileSync(file);
}

export function protectionSnapshot(cwd, manifest) {
  const paths = protectedPaths(manifest);
  const rules = thresholdRules(manifest);
  const map = new Map(rules);
  const fixed = sha().update(JSON.stringify([paths,rules]));
  const values = [];
  const state = sha();
  for (const name of paths) {
    const bytes = protectedBytes(cwd,name);
    const hash = sha().update(bytes).digest();
    state.update(hash);
    if (map.has(name)) {
      values.push(bounds(bytes.toString('utf8'),map.get(name)));
    } else fixed.update(hash);
  }
  const policy = paths.length ? fixed.digest('hex') : null;
  return {policy,values,hash:state.update(policy ?? '').digest('hex')};
}

function protection() {
  return protectionSnapshot(root,JSON.parse(readFileSync(join(root,'package.json'),'utf8')));
}

function stateKey(hash, policy) {
  return policy.values.length ? digest(hash + policy.hash) : hash;
}

function recipe() {
  try {
    const scripts = JSON.parse(readFileSync(join(root,'package.json'),'utf8')).scripts;
    if (typeof scripts?.['verify:quick'] !== 'string' || !scripts['verify:quick'].trim()) return null;
    return digest(JSON.stringify(Object.entries(scripts).sort(([a],[b]) => a.localeCompare(b))));
  } catch { return null; }
}

const win = process.platform === 'win32';
export function stopTree(child) {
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

// Shared process boundary. Neither consumer needs raw test output.
export function runNpm(cwd, environment, versionOnly = false) {
  const env = {...environment, CI:'true'};
  delete env.NODE_TEST_CONTEXT;
  const args = versionOnly ? ['--version'] : ['run','verify:quick'];
  const limit = versionOnly ? 6000 : timeout;
  const child = spawn(win ? 'cmd.exe' : 'npm',win ? ['/d','/s','/c','npm '+args.join(' ')] : args,
    {cwd,env,stdio:win ? ['ignore','pipe','pipe'] : 'ignore',windowsHide:true,detached:!win});
  // Windows can release cmd.exe before npm's children. Drain inherited pipes
  // without retaining output so close also observes those handles closing.
  child.stdout?.resume();
  child.stderr?.resume();
  return new Promise((resolve,reject) => {
    let timedOut = false, grace;
    const expiry = {kind:'timeout',limit};
    const timer = setTimeout(() => {
      timedOut = true;
      stopTree(child);
      grace = setTimeout(() => {
        child.stdout?.destroy();
        child.stderr?.destroy();
        child.unref();
        resolve(expiry);
      },1000);
    },limit);
    child.once('error',error => {
      clearTimeout(timer);
      if (!timedOut) reject(error);
    });
    child.once('close',(code,signal) => {
      clearTimeout(timer);
      clearTimeout(grace);
      resolve(timedOut ? expiry : {kind:'exit',code,signal});
    });
  });
}

// Pure decision policy. Stale or incomplete evidence always beats a zero exit.
export function decideCheck({result,protectionChanged,changed,partial,blocks,limit}) {
  if (protectionChanged) return 'protected';
  if (changed) return 'changed';
  if (result.kind === 'timeout') return 'timeout';
  if (result.kind !== 'exit' || !Number.isInteger(result.code) || result.signal) return 'interrupted';
  if (result.code === 0) return partial ? 'partial' : 'pass';
  return blocks < limit ? 'retry' : 'exhausted';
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
  const limit = input.max_blocks === 1 ? 1 : 2;
  // An atomic rename alone cannot serialize a read-modify-write transaction.
  // Hold the lock only for state transitions. Never steal a possibly live lock.
  const lock = file + '.lock';
  function transaction(fn) {
    try { mkdirSync(lock,{mode:0o700}); }
    catch (e) {
      if (e.code === 'EEXIST') return warn('Session busy or interrupted. Retry after the other hook finishes.');
      throw e;
    }
    try { return fn(read()); }
    finally { rmdirSync(lock); }
  }
  const reserved = transaction(reserve);
  if (!reserved.run) return reserved;
  const {s,run,before,partial,head,started,note,failures,policy} = reserved;
  let result, after, protectionChanged;
  try {
    result = await runNpm(root,projectEnv);
    after = fingerprint();
    protectionChanged = protection().hash !== policy.hash || recipe() !== s.recipe;
  } catch (e) {
    transaction(current => {
      if (current.turn === s.turn && current.running === run)
        save({...s,closed:true,passed:null});
    });
    throw e;
  }
  return transaction(publish);

  function reserve(s) {
    const failures = s.failures ?? (s.failed ? [s.failed] : []);
    if (!Array.isArray(failures) || failures.length > 2 || failures.some(v => typeof v !== 'string'))
      return warn('Invalid failure history. Start a fresh session.');
    if (event === 'UserPromptSubmit') {
      // A subagent report can trigger another Submit before the parent's Stop.
      if (prompt && prompt === s.prompt && s.base) return {};
      const carry = !!s.base && !s.finished && !s.closed;
      const turn = randomUUID();
      save({invalid:true,turn,prompt});
      const policy = carry ? null : protection();
      const base = carry ? s.base : stateKey(fingerprint().hash,policy);
      save({turn,prompt,base,recipe:carry ? s.recipe : recipe(),blocks:carry ? s.blocks : 0,
        protection:carry ? s.protection : policy.policy,bounds:carry ? s.bounds : policy.values,
        failures:carry ? failures : []});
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
    const policy = protection();
    if (policy.policy !== (s.protection ?? null) || !monotone(s.bounds ?? [],policy.values)) {
      save({...s,closed:true,passed:null});
      return warn('A protected file or its declaration changed. Review the reference before starting a new turn.');
    }
    const {hash,partial,head} = fingerprint();
    const before = stateKey(hash,policy);
    // Keep the strongest attempted bounds across failures and retries.
    s = {...s,bounds:policy.values};
    if (before === s.base && recipe() === s.recipe) {
      save({...s,finished:true,passed:null});
      return {};
    }
    if (input.permission_mode === 'plan') return warn('Plan mode is active. No script ran.');
    if (!s.recipe || recipe() !== s.recipe) {
      save({...s,closed:true,passed:null});
      return warn('The npm scripts are missing or have changed. Review package.json before running the check manually.');
    }
    if (failures.includes(before)) {
      save({...s,closed:true,passed:null});
      const reason = failures.at(-1) === before ? 'Files are unchanged since the last failure.' :
        'Failure cycle detected. This state already failed earlier in the turn.';
      return warn(reason + ' Run npm run verify:quick manually.');
    }
    if (s.passed === before && s.passedHead === head) return {systemMessage:'Previous PASS — the working tree fingerprint is unchanged within this turn. Tests were not rerun.' + note};
    const started = Date.now();
    const run = randomUUID();
    save({...s,running:run,passed:null,finished:false});
    return {s,run,before,partial,head,started,note,failures,policy};
  }

  function publish(current) {
    if (current.turn !== s.turn || current.running !== run)
      return warn('Another prompt or check superseded this run.');
    const next = {...s,passed:null,finished:false};
    const decision = decideCheck({result,protectionChanged,partial,blocks:s.blocks,limit,
      changed:stateKey(after.hash,policy) !== before || after.head !== head});
    if (decision === 'protected') {
      save({...next,closed:true});
      return warn('A protected file, its declaration or an npm script changed during verification.');
    }
    if (decision === 'partial') {
      save({...next,finished:true});
      return warn('Local tests passed, but at least one staged file differs from the working copy. Verify the commit in CI.');
    }
    if (decision === 'pass') {
      save({...next,finished:true,passed:before,passedHead:head,failures:[],failed:null});
      return {systemMessage:'PASS — npm run verify:quick, exit code 0, ' +
        ((Date.now()-started)/1000).toFixed(1) + ' s, fingerprint ' + before.slice(0,12) +
        '. This result covers the working tree only. Verify the commit and the user flow separately.' + note};
    }
    const problem = {
      changed:'Git state changed during verification',
      timeout:'timed out after ' + result.limit + ' ms',
      interrupted:'verification process interrupted'
    }[decision] ?? 'failed with exit code ' + result.code;
    const msg = 'npm run verify:quick — ' + problem + '.';
    if (decision !== 'retry') {
      save({...next,closed:true});
      return warn(msg + ' Run the check manually.');
    }
    save({...next,failures:[...failures,before].slice(-limit),blocks:s.blocks+1});
    const guidance = failures.length
      ? 'Two different states failed. Compare the failing assertion with your last edit and revise the diagnosis. '
      : 'Run npm run verify:quick for details if needed. ';
    return {decision:'block',reason:msg + ' Retry ' + (s.blocks+1) +
      '/' + limit + '. ' + guidance + 'Fix only the underlying issue within scope. ' +
      'Do not weaken checks to get a pass. If blocked, report UNVERIFIED, the cause, and the next step. ' +
      'The hook will skip automatic retries while the files remain unchanged.'};
  }
}

// Keep the installed hook self-contained. The CLI imports the same primitives.
if (import.meta.main ?? (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))) {
  try { console.log(JSON.stringify(await main())); }
  catch (e) {
    const msg = e.constructor === Error && !e.code && !e.cmd && !e.stderr && !('status' in e)
      ? e.message : 'Verification unavailable. Check Git, the initial commit, Node.js, npm, package.json, and the hook configuration.';
    console.log(JSON.stringify(warn(msg)));
  }
}
