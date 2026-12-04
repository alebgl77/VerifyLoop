// Explicit, user-initiated Muse Code run. No automatic agent retry.
import { spawnSync } from 'node:child_process';
import { realpathSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { resolve } from 'node:path';

function run() {
  const str = { type:'string' };
  const {values:v} = parseArgs({options:{'prompt-file':str,model:str,report:str,run:{type:'boolean'}}});
  if (!v['prompt-file']) throw Error('Usage: node muse.mjs --prompt-file TASK.txt [--model LABEL] [--report FILE.html] [--run]');
  const task = resolve(v['prompt-file']);
  if (!statSync(task).isFile()) throw Error('Provide a task file.');
  if (v.report && (!/\.html?$/i.test(v.report) || statSync(v.report,{throwIfNoEntry:false})))
    throw Error('Use a new HTML report path.');
  if (v.model !== undefined && (!v.model.trim() || v.model.length>100 || /[\x00-\x1f\x7f]/.test(v.model)))
    throw Error('Use a short report label.');
  const cli = fileURLToPath(new URL('./verifyloop.mjs',import.meta.url));
  const node = args => spawnSync(process.execPath,[cli,...args],{stdio:'inherit'}).status;
  if (node(['doctor']) !== 0) return 2;
  const scripts = () => JSON.stringify(JSON.parse(readFileSync('package.json','utf8')).scripts);
  const baseline = scripts();
  if (!v.run) {
    console.log('Preview only. --run starts muse exec in this project and can incur provider charges. A local check follows a successful exit.');
    return 0;
  }
  const cwd = realpathSync(process.cwd());
  const agent = spawnSync('muse',['exec','--prompt-file',task],{stdio:'inherit',shell:false});
  if (agent.error || agent.status !== 0) throw Error('Muse failed or is unavailable. No local pass was issued.');
  if (realpathSync(process.cwd()) !== cwd || scripts() !== baseline)
    throw Error('Project or npm scripts changed. Review them before running a manual check.');
  return node(['check','--agent','Muse Code',...(v.model ? ['--model',v.model] : []),...(v.report ? ['--report',v.report] : [])]) ?? 2;
}
try {process.exitCode=run();}
catch (e) {console.error('UNVERIFIED · '+(e.code || e.message)); process.exitCode=2;}
