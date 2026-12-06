/** Public benchmark entry point. See docs/BENCHMARK.md for fixture rules. */
import { parseArgs } from 'node:util';
import { loadCases, runCases } from './evals/runner.mjs';

function main() {
  const {values} = parseArgs({options:{json:{type:'boolean'}, list:{type:'boolean'}, case:{type:'string'}}});
  const all = loadCases();
  const cases = values.case === undefined ? all : all.filter(item => item.id === values.case);
  if (!cases.length) throw Error('Unknown scenario. Run node benchmark.mjs --list to see available ids.');
  if (values.list) {
    const rows = cases.map(({id,name,reason}) => ({id,name,reason}));
    console.log(values.json ? JSON.stringify(rows,null,2) : rows.map(r => r.id + '  ' + r.name).join('\n'));
    return;
  }
  const {summary,results} = runCases(cases);
  if (values.json) {
    console.log(JSON.stringify({ summary, results }, null, 2));
  } else {
    for (const r of results) {
      const trace = r.observations.map(o => o.ok ? o.actual :
        `${o.actual} (${o.starts} starts, expected ${o.expected} with ${o.expectedStarts})`).join(' → ');
      console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.name} | ${trace} | ${r.checkStarts} checks | ${r.hookMs} ms in hooks`);
      if (r.error) console.error(r.error);
    }
    console.log(`\n${summary.matched}/${summary.scenarios} scenarios matched, ${summary.stops} Stops, ` +
      `${summary.checkStarts} check starts, ${summary.unexpectedPasses} unexpected passes, ${summary.elapsedMs} ms total.`);
  }
  if (summary.matched !== summary.scenarios) process.exitCode = 1;
}

try { main(); }
catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
