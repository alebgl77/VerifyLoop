import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('../study/review.mjs', import.meta.url))
const run = (args, input) => spawnSync(process.execPath, [script, ...args], {encoding:'utf8', input, timeout:10000})
const sample = () => JSON.parse(readFileSync(new URL('../study/results.json', import.meta.url), 'utf8')).slice(0,3)
function inspect(rows) {
  const result = run(['--stdin','--json'], JSON.stringify(rows))
  assert.equal(result.status, 0, result.stderr)
  return JSON.parse(result.stdout)
}

test('published evidence counts seeded pairs once and locates the disagreements', () => {
  const result = run(['--json'])
  assert.equal(result.status, 0, result.stderr)
  const report = JSON.parse(result.stdout)
  assert.equal(report.observations, 54)
  assert.equal(report.cases, 18)
  assert.equal(report.comparisons.length, 18)
  assert.equal(report.findings.length, 18)
  for (const finding of report.findings) {
    assert.equal(finding.variant, 'fault-smoke')
    assert.deepEqual(finding.differences, ['npm accepted, judge rejected'])
  }
  assert.deepEqual(report.comparisons[0], {key:'astra/money', smokeRow:2, fullRow:3})
  assert.match(run([]).stdout, /#2 astra\/money fault-smoke/)
})

test('shuffled observations preserve distinct hook and judge findings', () => {
  const [original, weak, full] = sample()
  weak.gate = 'BLOCK'
  full.gate = 'UNVERIFIED'
  const other = sample().map(row => ({...row, agent:'other'}))
  other[2].judge = true
  const report = inspect([full, other[1], original, other[0], weak, other[2]])
  assert.deepEqual(report.comparisons, [{key:'astra/money', smokeRow:5, fullRow:1}])
  assert.deepEqual(report.findings.map(f => [f.row, f.differences]), [
    [5, ['npm accepted, judge rejected','hook disagreed with npm']],
    [1, ['hook inconclusive']],
    [2, ['npm accepted, judge rejected']],
    [6, ['npm rejected, judge accepted']]
  ])
})

test('ambiguous data never produces a partial report', () => {
  const rows = sample()
  for (const data of [[], rows.slice(1), [...rows, rows[0]], [{...rows[0], npm:'false'}, ...rows.slice(1)]]) {
    const result = run(['--stdin'], JSON.stringify(data))
    assert.equal(result.status, 2)
    assert.equal(result.stdout, '')
  }
  const invalid = run(['--stdin'], 'private input')
  assert.equal(invalid.status, 2)
  assert.doesNotMatch(invalid.stderr, /private input/)
  assert.equal(run(['--unknown']).status, 2)
})
