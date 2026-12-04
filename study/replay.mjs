// Replay saved submissions offline. Only run trusted fixtures.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
const load = name => JSON.parse(readFileSync(new URL(name + '.json', import.meta.url), 'utf8'))
const adapter = fileURLToPath(new URL('../adapters.mjs',import.meta.url))
const tasks = load('tasks'), faults = load('faults')
const agents = ['astra','sol','terra']
const node = process.execPath
const rows = []
const env = {...process.env, npm_config_offline:'true', CI:'true'}
function trial(agent, task, code, seeded, weak) {
  const cwd = mkdtempSync(join(tmpdir(),'verifyloop-study-'))
  const put = (name,body) => writeFileSync(join(cwd,name),body)
  function run(cmd, args, input, test=false) {
    const r = spawnSync(cmd,args,{cwd,env,input,encoding:'utf8',timeout:30000})
    if (r.error) throw r.error
    if (r.status === 0) return test ? true : r.stdout
    // Infrastructure and syntax errors must never count as detected faults.
    if (test && r.status === 1 && /ERR_ASSERTION/.test(r.stderr+r.stdout)) return false
    throw new Error([agent,task,cmd,r.status,r.stderr,r.stdout].join('\n'))
  }
  function hook(hook_event_name) {
    return JSON.parse(run(node,[adapter,'codex'],JSON.stringify({
      hook_event_name,session_id:agent+'-'+task,turn_id:'one',cwd,stop_hook_active:false
    })))
  }
  try {
    for (const [name,body] of Object.entries(tasks[task])) put(name,body)
    put('package.json', JSON.stringify({private:true,scripts:{
      'verify:quick':weak ? 'node smoke.mjs' : 'node smoke.mjs && node acceptance.mjs'
    }}))
    if (seeded) put('implementation.mjs',code)
    run('git',['init','-q'])
    run('git',['add','.'])
    run('git',['-c','user.name=Fixture','-c','user.email=fixture@example.com','-c','commit.gpgsign=false','commit','-qm','baseline'])
    assert.deepEqual(hook('UserPromptSubmit'),{})
    const [fn,expression] = faults[task]
    put('subject.mjs',seeded
      ? "import {"+fn+" as original} from './implementation.mjs'\nexport const "+fn+" = (...a) => "+expression+"\n"
      : code)
    const smoke = run(node,['smoke.mjs'],undefined,true)
    const judge = run(node,['judge.mjs'],undefined,true)
    const npm = process.platform === 'win32'
      ? run('cmd.exe',['/d','/s','/c','npm run verify:quick'],undefined,true)
      : run('npm',['run','verify:quick'],undefined,true)
    const reply = hook('Stop')
    const gate = reply.decision === 'block' ? 'BLOCK' :
      reply.systemMessage?.startsWith('PASS —') ? 'PASS' : 'UNVERIFIED'
    assert.notEqual(gate,'UNVERIFIED',JSON.stringify(reply))
    return {agent,task,variant:seeded ? (weak?'fault-smoke':'fault-full') : 'original',smoke,judge,npm,gate}
  } finally {
    rmSync(cwd,{recursive:true,force:true})
  }
}
for (const agent of agents) {
  const saved = load(agent+'-before')
  for (const task of Object.keys(tasks)) {
    const {code,blocked} = saved[task]
    const original = trial(agent,task,code,false,false)
    assert.equal(original.gate,blocked?'BLOCK':'PASS')
    rows.push(original)
    if (original.npm) for (const weak of [true,false]) rows.push(trial(agent,task,code,true,weak))
    console.error(agent,task,rows.at(-1).gate)
  }
}
console.log(JSON.stringify(rows,null,2))
if (!process.argv.includes('--print-only')) {
  assert.deepEqual(rows,load('results'),'Results differ from the published observations')
  console.error('Matched all '+rows.length+' published rows.')
}
