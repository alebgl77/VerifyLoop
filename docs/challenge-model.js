// Browser model of fixed examples, never a substitute for running the project.
// The tests compare the decisions with the CLI cases and the published study.
export const defaults = {
  eval: {min:70, score:78, flexible:0, budget:20},
  rag: {filter:0},
  review: {invoices:1, perInvoice:0},
  tools: {step:1},
  study: {agent:0, task:0}
}
const bounds = {min:[50,100], score:[0,100], flexible:[0,1], budget:[0,40],
  filter:[0,1], invoices:[1,2], perInvoice:[0,1], step:[1,3], agent:[0,2], task:[0,5]}

export function parse(hash) {
  const parts = hash.replace(/^#/, '').split('/')
  const lang = ['en','fr','es'].includes(parts[0]) ? parts.shift() : 'en'
  const id = Object.hasOwn(defaults,parts[0]) ? parts.shift() : 'eval'
  const values = {...defaults[id]}
  Object.keys(values).forEach((key,i) => {
    const [low,high] = bounds[key]
    const value = parts[i]
    if (/^\d{1,3}$/.test(value) && +value >= low && +value <= high) values[key] = +value
  })
  return {id,lang,values}
}

export function link({lang,id,values=defaults[id]}) {
  const args = Object.keys(defaults[id]).map(k => values[k])
  const base = Object.values(defaults[id])
  while (args.length && args.at(-1) === base[args.length-1]) args.pop()
  return '#' + [lang === 'en' ? '' : lang,id,...args].filter(x => x !== '').join('/')
}

export function evaluatePolicy({min,score,flexible,budget}) {
  // A fresh Stop after a code edit. Decimal inputs are represented as integer percentages.
  const allowed = flexible ? min >= 80 && budget <= 20 : min === 90
  const met = score >= min && (!flexible || 10 <= budget)
  return {allowed,met,gate:!allowed ? 'UNVERIFIED' : met ? 'PASS' : 'BLOCK'}
}

export function payments({invoices,perInvoice}) {
  const expected = ['INV-42','INV-43'].slice(0,invoices)
  const ledger = new Map()
  for (const invoice of expected) {
    for (let attempt=1; attempt<=2; attempt++) {
      const key = perInvoice ? invoice : 'fixed'
      if (!ledger.has(key)) ledger.set(key,invoice)
    }
  }
  const actual = [...ledger.values()]
  return {expected,actual,gate:actual.length === expected.length ? 'PASS' : 'BLOCK'}
}

export function retrieve({filter}) {
  const docs = [['A-1','A','invoice'],['B-1','B','invoice'],['A-2','A','memo']]
  const actual = docs.filter(([,tenant,text]) =>
    (!filter || tenant === 'A') && text.includes('invoice')).map(([id]) => id)
  return {actual,gate:actual.join() === 'A-1' ? 'PASS' : 'BLOCK'}
}

// Recorded Stop events. The third edit reuses a failed snapshot, so no test runs.
export const retries = [
  {field:'attempt',gate:'BLOCK',starts:1,evidence:2},
  {field:'requestId',gate:'BLOCK',starts:1,evidence:2},
  {field:'attempt',gate:'UNVERIFIED',starts:0,evidence:null}
]

export const agents = ['astra','sol','terra']
export const tasks = ['money','calendar','search','csv','queue','merge']
// Compact projection of study/results.json in its original row order.
// Each tuple contains the agent, task, variant, judge, npm and hook result.
const observed = [
  ['astra','money','original',true,true,'PASS'],
  ['astra','money','fault-smoke',false,true,'PASS'],
  ['astra','money','fault-full',false,false,'BLOCK'],
  ['astra','calendar','original',true,true,'PASS'],
  ['astra','calendar','fault-smoke',false,true,'PASS'],
  ['astra','calendar','fault-full',false,false,'BLOCK'],
  ['astra','search','original',true,true,'PASS'],
  ['astra','search','fault-smoke',false,true,'PASS'],
  ['astra','search','fault-full',false,false,'BLOCK'],
  ['astra','csv','original',true,true,'PASS'],
  ['astra','csv','fault-smoke',false,true,'PASS'],
  ['astra','csv','fault-full',false,false,'BLOCK'],
  ['astra','queue','original',true,true,'PASS'],
  ['astra','queue','fault-smoke',false,true,'PASS'],
  ['astra','queue','fault-full',false,false,'BLOCK'],
  ['astra','merge','original',true,true,'PASS'],
  ['astra','merge','fault-smoke',false,true,'PASS'],
  ['astra','merge','fault-full',false,false,'BLOCK'],
  ['sol','money','original',true,true,'PASS'],
  ['sol','money','fault-smoke',false,true,'PASS'],
  ['sol','money','fault-full',false,false,'BLOCK'],
  ['sol','calendar','original',true,true,'PASS'],
  ['sol','calendar','fault-smoke',false,true,'PASS'],
  ['sol','calendar','fault-full',false,false,'BLOCK'],
  ['sol','search','original',true,true,'PASS'],
  ['sol','search','fault-smoke',false,true,'PASS'],
  ['sol','search','fault-full',false,false,'BLOCK'],
  ['sol','csv','original',true,true,'PASS'],
  ['sol','csv','fault-smoke',false,true,'PASS'],
  ['sol','csv','fault-full',false,false,'BLOCK'],
  ['sol','queue','original',true,true,'PASS'],
  ['sol','queue','fault-smoke',false,true,'PASS'],
  ['sol','queue','fault-full',false,false,'BLOCK'],
  ['sol','merge','original',true,true,'PASS'],
  ['sol','merge','fault-smoke',false,true,'PASS'],
  ['sol','merge','fault-full',false,false,'BLOCK'],
  ['terra','money','original',true,true,'PASS'],
  ['terra','money','fault-smoke',false,true,'PASS'],
  ['terra','money','fault-full',false,false,'BLOCK'],
  ['terra','calendar','original',true,true,'PASS'],
  ['terra','calendar','fault-smoke',false,true,'PASS'],
  ['terra','calendar','fault-full',false,false,'BLOCK'],
  ['terra','search','original',true,true,'PASS'],
  ['terra','search','fault-smoke',false,true,'PASS'],
  ['terra','search','fault-full',false,false,'BLOCK'],
  ['terra','csv','original',true,true,'PASS'],
  ['terra','csv','fault-smoke',false,true,'PASS'],
  ['terra','csv','fault-full',false,false,'BLOCK'],
  ['terra','queue','original',true,true,'PASS'],
  ['terra','queue','fault-smoke',false,true,'PASS'],
  ['terra','queue','fault-full',false,false,'BLOCK'],
  ['terra','merge','original',true,true,'PASS'],
  ['terra','merge','fault-smoke',false,true,'PASS'],
  ['terra','merge','fault-full',false,false,'BLOCK']
]
export function group({agent,task}) {
  return observed.map(([who,what,variant,judge,npm,gate],i) =>
    ({agent:who,task:what,row:i+1,variant,judge,npm,gate}))
    .filter(r => r.agent === agents[agent] && r.task === tasks[task])
}
