// Read observation data only. Never load a submission or invoke a project check.
import { readFileSync } from 'node:fs'

const variants = ['original', 'fault-smoke', 'fault-full']
const label = value => typeof value === 'string' && /^[a-zA-Z0-9_.-]{1,80}$/.test(value)

function review(rows) {
  if (!Array.isArray(rows) || !rows.length) throw Error('Expected a nonempty array of observations.')
  const groups = new Map()
  for (const [index, row] of rows.entries()) {
    const {agent, task, variant, judge, npm, gate, smoke} = row ?? {}
    const number = index + 1
    if (!label(agent) || !label(task) || !variants.includes(variant) ||
        ![judge, npm, smoke].every(v => typeof v === 'boolean') ||
        !['PASS','BLOCK','UNVERIFIED'].includes(gate)) throw Error('Invalid observation at row ' + number)
    const key = agent + '/' + task
    if (!groups.has(key)) groups.set(key, new Map())
    const group = groups.get(key)
    if (group.has(variant)) throw Error('Duplicate observation at row ' + number)
    group.set(variant, {number, judge, npm, gate})
  }

  const findings = []
  const comparisons = []
  for (const [key, group] of groups) {
    if (group.size !== variants.length) throw Error('Incomplete comparison for ' + key)
    for (const variant of variants) {
      const {number, judge, npm, gate} = group.get(variant)
      const differences = []
      if (judge !== npm) differences.push(judge ? 'npm rejected, judge accepted' : 'npm accepted, judge rejected')
      if (gate === 'UNVERIFIED') differences.push('hook inconclusive')
      else if ((gate === 'PASS') !== npm) differences.push('hook disagreed with npm')
      if (differences.length) findings.push({key, variant, row:number, differences})
    }
    const weak = group.get('fault-smoke')
    const full = group.get('fault-full')
    if (!weak.judge && !full.judge && weak.npm && !full.npm) {
      comparisons.push({key, smokeRow:weak.number, fullRow:full.number})
    }
  }
  return {observations:rows.length, cases:groups.size, findings, comparisons}
}

const args = process.argv.slice(2)
try {
  const stdin = args[0] === '--stdin'
  if (stdin) args.shift()
  if (args.length && (args.length !== 1 || args[0] !== '--json')) {
    throw Error('Usage: node study/review.mjs [--stdin] [--json]')
  }
  const input = stdin ? 0 : new URL('results.json', import.meta.url)
  const report = review(JSON.parse(readFileSync(input, 'utf8')))
  if (args.includes('--json')) console.log(JSON.stringify(report, null, 2))
  else {
    console.log(report.observations + ' observations across ' + report.cases + ' agent/task groups. Input rows start at 1.')
    console.log('Seeded faults missed by smoke tests and caught by the full suite (judge rejected both variants): ' +
      report.comparisons.length + '/' + report.cases)
    for (const {key, variant, row, differences} of report.findings) {
      console.log('#' + row + ' ' + key + ' ' + variant + ' | ' + differences.join(' | '))
    }
    console.log('Disagreements identify rows to inspect. The judge can also be wrong.')
  }
} catch (error) {
  console.error(error instanceof SyntaxError ? 'Invalid observation JSON.' : error.message)
  process.exitCode = 2
}
