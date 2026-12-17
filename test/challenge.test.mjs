import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {bounds,monotone} from '../.claude/scripts/loop.mjs'
import {parse,link,defaults,evaluatePolicy,group,agents,tasks,payments,retrieve,retries} from '../docs/challenge-model.js'

test('existing links, shared experiments and all three languages round-trip', () => {
  for (const lang of ['en','fr','es']) {
    for (const [id,values] of Object.entries(defaults)) {
      const expected = {id,lang,values}
      assert.deepEqual(parse(link(expected)),expected)
    }
  }
  for (const hash of ['#fr/eval','#rag','#tools/3','#fr/eval/85/0/1/0','#es/study/2/5','#review/2/1']) {
    assert.equal(link(parse(hash)),hash)
  }
  assert.equal(link(parse('#fr/eval/44/110/NaN/1234')),'#fr/eval')
  assert.equal(link(parse('#constructor')),'#eval')
  assert.equal(link(parse('#study/999/6')),'#study')
})

test('fixed reference and threshold simulation match the hook’s numeric rules', () => {
  assert.deepEqual(evaluatePolicy(defaults.eval),{allowed:false,met:true,gate:'UNVERIFIED'})
  assert.equal(evaluatePolicy({...defaults.eval,min:90}).gate,'BLOCK')
  assert.equal(evaluatePolicy({...defaults.eval,min:90,score:90}).gate,'PASS')
  assert.equal(evaluatePolicy({...defaults.eval,min:91,score:91}).gate,'UNVERIFIED')
  const limits = (min,budget) => bounds(JSON.stringify({minScore:min/100,maxError:budget/100}),
    [['minScore','min'],['maxError','max']])
  const base = limits(80,20)
  for (let min=50; min<=100; min++) for (let budget=0; budget<=40; budget++) {
    const allowed = monotone([base],[limits(min,budget)])
    for (const score of [0,78,90,100]) {
      const met = score>=min && 10<=budget
      assert.deepEqual(evaluatePolicy({min,score,budget,flexible:1}),
        {allowed,met,gate:!allowed?'UNVERIFIED':met?'PASS':'BLOCK'})
    }
  }
})

test('the browser explains the RAG leak, lost payment and skipped third retry', () => {
  assert.deepEqual(retrieve({filter:0}),{actual:['A-1','B-1'],gate:'BLOCK'})
  assert.deepEqual(retrieve({filter:1}),{actual:['A-1'],gate:'PASS'})
  assert.equal(payments({invoices:1,perInvoice:0}).gate,'PASS')
  assert.deepEqual(payments({invoices:2,perInvoice:0}),
    {actual:['INV-42'],expected:['INV-42','INV-43'],gate:'BLOCK'})
  assert.deepEqual(payments({invoices:2,perInvoice:1}).actual,['INV-42','INV-43'])
  assert.deepEqual(retries.map(x=>[x.gate,x.starts,x.evidence]),
    [['BLOCK',1,2],['BLOCK',1,2],['UNVERIFIED',0,null]])
})

test('each displayed row has the same number, task and verdicts as the published observation', () => {
  const saved = JSON.parse(readFileSync(new URL('../study/results.json',import.meta.url),'utf8'))
  const seen = new Set()
  for (const agent of agents.keys()) for (const task of tasks.keys()) {
    const rows = group({agent,task})
    assert.deepEqual(rows.map(r=>r.variant),['original','fault-smoke','fault-full'])
    for (const {row,...fields} of rows) {
      const {smoke,...record} = saved[row-1]
      assert.deepEqual(fields,record)
      seen.add(row)
    }
  }
  assert.equal(seen.size,54)
  assert.equal(seen.size,saved.length)
})
