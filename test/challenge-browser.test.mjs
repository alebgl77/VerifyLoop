import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {readFileSync, mkdtempSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'

// Use the browser bundled with the hosted Linux runner. No browser required by the CLI.
const hosted = process.env.GITHUB_ACTIONS === 'true' && process.platform === 'linux'
  && process.versions.node.split('.')[0] === '24'
const chrome = process.env.VERIFYLOOP_TEST_CHROME || (hosted ? 'google-chrome' : '')

function exercise() {
  const frame = document.querySelector('iframe')
  const d = frame.contentDocument
  const w = frame.contentWindow
  const find = selector => d.querySelector(selector)
  const assert = (ok,label) => { if (!ok) throw Error(label+' at '+w.location.hash+' width '+frame.width) }
  const route = hash => {
    w.history.replaceState(null,'',hash)
    w.dispatchEvent(new w.HashChangeEvent('hashchange'))
  }
  const input = (selector,value,event) => {
    const field = find(selector)
    field.focus()
    field.value = String(value)
    field.dispatchEvent(new w.Event(event,{bubbles:true}))
    assert(d.activeElement===find(selector),'lost focus '+selector)
  }
  const gate = value => assert(find('.status').textContent===value,'expected '+value)
  const click = selector => find(selector).click()
  try {
    assert(find('#cases a') && d.styleSheets.length,'app or stylesheet missing')
    for (const prefix of ['#','#fr/','#es/']) {
      for (const key of ['eval','rag','review','tools','study']) {
        route(prefix+key)
        assert(find('[aria-current]').hash===prefix+key,'case link')
        assert(find('#lang').value===(prefix.slice(1,3)||'en'),'language')
        assert(find('#cmd').textContent.includes('git clone'),'local command')
        find('details').open = true
        for (const width of [320,390,768,1024,1440]) {
          frame.width = String(width)
          assert(d.documentElement.scrollWidth<=d.documentElement.clientWidth,'horizontal overflow')
          const box = find('#inputs').getBoundingClientRect()
          const result = find('#decision').getBoundingClientRect()
          assert(box.width>200 && (result.left>=box.right-1 || result.top>=box.bottom-1),'overlapping columns')
        }
      }
      route(prefix+'eval')
      gate('UNVERIFIED')
      click('#next')
      gate('BLOCK')
      click('#next')
      gate('PASS')
      input('#flexible',1,'change')
      input('#budget',25,'input')
      gate('UNVERIFIED')
      click('#reset')
      assert(!find('#budget'),'policy reset')
      input('#min',90,'input')
      input('#score',92,'input')
      gate('PASS')
      assert(w.location.hash===prefix+'eval/90/92','shareable settings')
      route(prefix+'rag')
      gate('BLOCK')
      click('[data-key=filter][data-value="1"]')
      gate('PASS')
      route(prefix+'review')
      gate('PASS')
      click('#next')
      gate('BLOCK')
      assert(find('#decision').textContent.includes('INV-43'),'missing invoice')
      click('#next')
      gate('PASS')
      route(prefix+'tools')
      gate('BLOCK')
      click('#next')
      gate('BLOCK')
      click('#next')
      gate('UNVERIFIED')
      route(prefix+'study')
      input('#agent',2,'change')
      input('#task',5,'change')
      assert(find('tbody tr:last-child td').textContent==='54','last study row')
    }
    document.querySelector('output').textContent = 'browser checks passed'
  } catch (error) {
    document.querySelector('output').textContent = String(error)
  }
}

test('interactive review in Chrome across 5 widths, 5 cases and 3 languages',{skip:!chrome},async t=>{
  const resources = new Map()
  for (const [name,mime] of Object.entries({'challenge.html':'text/html','challenge.css':'text/css',
    'challenge-model.js':'text/javascript','challenge.js':'text/javascript'})) {
    resources.set('/'+name,[mime,readFileSync(new URL('../docs/'+name,import.meta.url))])
  }
  const html = '<!doctype html><output>pending</output><iframe src="/challenge.html" height="900"></iframe>'+
    '<script>window.onload = '+exercise.toString()+'</script>'
  resources.set('/',['text/html',html])
  const server = createServer((req,res)=>{
    const resource = resources.get(req.url.split('?')[0])
    if (!resource) return res.writeHead(404).end()
    res.writeHead(200,{'Content-Type':resource[0]+'; charset=utf-8'}).end(resource[1])
  })
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve))
  t.after(()=>server.close())
  const profile = mkdtempSync(join(tmpdir(),'verifyloop-browser-'))
  t.after(()=>rmSync(profile,{recursive:true,force:true,maxRetries:5}))
  const {stdout} = await promisify(execFile)(chrome,['--headless','--disable-gpu','--no-first-run',
    '--disable-background-networking','--user-data-dir='+profile,'--dump-dom',
    'http://127.0.0.1:'+server.address().port+'/'],{timeout:30000})
  assert.equal(stdout.match(/<output>(.*?)<\/output>/)?.[1],'browser checks passed')
})
