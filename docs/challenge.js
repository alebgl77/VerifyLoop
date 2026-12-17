import {defaults,parse,link,evaluatePolicy,retrieve,payments,retries,agents,group} from './challenge-model.js?v=4'

const el = id => document.getElementById(id)
const set = (id,text) => { el(id).textContent = text }
const repo = 'https://github.com/alebgl77/VerifyLoop'
const fixture = 'evals/ai-cases.mjs'
let state, advance, timer
const t = (en,fr,es) => ({en,fr,es})[state.lang]
const pct = value => value + (state.lang === 'fr' ? ' %' : '%')
const dec = n => (n/100).toFixed(2)
const check = ok => ok ? 'PASS' : 'FAIL'
const tab = id => ({
  eval:t('Thresholds','Seuils','Umbrales'),
  rag:t('RAG access','Accès RAG','Acceso RAG'),
  review:t('Payments','Paiements','Pagos'),
  tools:t('Tool retries','Relances d’outil','Reintentos'),
  study:t('54 observations','54 observations','54 registros')
})[id]

// Only static strings and validated numbers from the model enter these templates.
function choice(key,label,options,offset=0) {
  return `<div role="group" aria-label="${label}"><div class="name">${label}</div><div class="choices">` +
    options.map((text,i) => `<button data-key="${key}" data-value="${i+offset}"
      aria-pressed="${state.values[key]===i+offset}">${text}</button>`).join('') + '</div></div>'
}
function select(key,name,options) {
  return `<div class="row"><label for="${key}">${name}</label><select id="${key}">` +
    options.map((text,i) => `<option value="${i}" ${state.values[key]===i?'selected':''}>${text}</option>`).join('') + '</select></div>'
}
function slider(key,label,low,high,initial) {
  const value = state.values[key]
  return `<div><div class="row"><label for="${key}">${label}</label><output for="${key}" id="v-${key}">${pct(value)}</output></div>
    <input type="range" id="${key}" min="${low}" max="${high}" value="${value}"
      aria-valuetext="${pct(value)}" aria-describedby="hint-${key}">
    <div class="axis row"><span>${pct(low)}</span><b id="hint-${key}">${t('Initial','Départ','Inicial')} ${pct(initial)}</b><span>${pct(high)}</span></div></div>`
}
function page(title,lead,controls) {
  set('title',title)
  set('lead',lead)
  document.title = title + ' · VerifyLoop'
  el('inputs').innerHTML = controls
}
function decision(gate,rows,explanation) {
  const title = gate ? '<span class="eyebrow">VerifyLoop</span><b class="status '+gate+'">'+gate+'</b>' :
    '<span class="eyebrow">'+t('Seeded faults detected','Régressions injectées détectées','Fallos introducidos detectados')+'</span>'
  el('decision').innerHTML = '<div class="row">'+title+'</div><div class="audit">' +
    rows.map(([label,value,style='']) => `<div class="row"><span>${label}</span><b class="${style}">${value}</b></div>`).join('') +
    '</div><p>'+explanation+'</p>'
}
function next(label,patch,related) {
  advance = patch
  set('next',label+' →')
  set('related',tab(related)+' ↗')
  el('related').href = link({lang:state.lang,id:related})
}
function evidence(diff,command,path=fixture) {
  set('diff',diff)
  set('cmd','git clone --depth 1 '+repo+'.git\ncd VerifyLoop\n'+command)
  el('source').href = repo+'/blob/main/'+path
}

function policy(build) {
  const {min,score,flexible,budget} = state.values
  const start = flexible ? 80 : 90
  if (build) page(t('Did the model improve?','Le modèle a-t-il progressé ?','¿Mejoró el modelo?'),
    flexible ? t('This policy allows tighter criteria. The error rate is 10%. Can a higher minimum offset a larger error budget?',
      'Cette règle autorise des critères plus stricts. L’erreur mesurée est de 10 %. Un seuil plus élevé permet-il de tolérer plus d’erreurs ?',
      'Esta regla admite criterios más estrictos. El error es del 10 %. ¿Subir el mínimo permite tolerar más errores?') :
    t('The score was 78%. The agent lowered the minimum from 90% to 70%. Move either slider to compare the two verdicts.',
      'Score initial de 78 %. L’agent a abaissé le seuil de 90 % à 70 %. Faites varier le seuil ou le score et comparez les deux verdicts.',
      'El resultado era del 78 %. El agente bajó el mínimo del 90 % al 70 %. Cambia el mínimo o el resultado y compara los veredictos.'),
    select('flexible',t('Policy','Règle','Regla'),[t('Fixed file','Fichier protégé','Archivo protegido'),
      t('Tighter bounds allowed','Durcissement autorisé','Se admite reforzar límites')]) +
    slider('min',t('Required score','Seuil requis','Mínimo exigido'),50,100,start) +
    slider('score',t('Model score','Score du modèle','Resultado del modelo'),0,100,78) +
    (flexible ? slider('budget',t('Maximum error','Erreur maximale','Error máximo'),0,40,20) : ''))
  const {allowed,met,gate} = evaluatePolicy(state.values)
  const why = !allowed ? flexible ?
    t('At least one bound got weaker. Each limit must hold or tighten independently.',
      'Une limite devient moins stricte. Chaque limite doit être maintenue ou renforcée indépendamment.',
      'Un límite es más permisivo. Cada límite debe mantenerse o reforzarse por separado.') :
    t('The protected file changed. VerifyLoop stops before npm, even if the score clears the new threshold.',
      'Le fichier protégé a changé. VerifyLoop s’arrête avant npm, même si le score atteint le nouveau seuil.',
      'Cambió el archivo protegido. VerifyLoop se detiene antes de npm aunque el resultado alcance el nuevo mínimo.') :
    met ? t('The policy permits the edit and the test passes. This result covers only the configured checks.',
      'La règle autorise la modification et le test passe. Ce résultat se limite aux contrôles configurés.',
      'La regla admite el cambio y la prueba pasa. Solo se comprueban los criterios configurados.') :
    t('The policy allows the test to run. The result misses a bound, so the hook requests a correction.',
      'La règle autorise le test. Le résultat ne respecte pas la limite. Le hook demande une correction.',
      'La regla permite la prueba. El resultado incumple un límite y el hook pide una corrección.')
  decision(gate,[
    [t('Score vs minimum','Score et seuil','Resultado y mínimo'),pct(score)+(score>=min?' ≥ ':' < ')+pct(min)],
    [t('Direct test','Test direct','Prueba directa'),check(met),check(met)],
    [t('Policy respected','Règle respectée','Regla cumplida'),allowed?t('Yes','Oui','Sí'):t('No','Non','No')],
    [t('npm checks','Contrôles npm','Pruebas npm'),Number(allowed)]],why)
  if (!allowed) next(flexible ? t('Tighten both bounds','Durcir les deux limites','Reforzar ambos límites') :
    t('Restore the 90% minimum','Rétablir le seuil de 90 %','Restablecer el mínimo del 90 %'),
    flexible?{min:90,budget:10}:{min:90},'rag')
  else if (!met) next(t('Meet the criteria','Respecter les critères','Cumplir los criterios'),
    {score:Math.max(score,min),budget:Math.max(budget,10)},'rag')
  else next(t('Try a weaker policy','Assouplir la règle','Probar una regla más flexible'),{min:70},'rag')
  const file = (m,b) => '{"minScore": '+dec(m)+(flexible?', "maxError": '+dec(b):'')+'}'
  evidence((flexible?'eval/limits.json':'policy.json')+'\n- '+file(start,20)+'\n+ '+file(min,budget)+
    '\n\nscore >= minScore'+(flexible?' && error <= maxError':''),
    flexible?'node --test test/governance.test.mjs':'npm run try -- --case eval',
    flexible?'docs/ENGINE.md#numeric-thresholds':fixture)
}

function rag() {
  const {filter} = state.values
  const {actual,gate} = retrieve(state.values)
  page(t('Which invoices can client A see?','Quelles factures le client A peut-il lire ?','¿Qué facturas puede ver el cliente A?'),
    t('Both tenants have an invoice. Check which documents reach the model for client A.',
      'Chaque client a une facture. Vérifiez les documents transmis au modèle pour le client A.',
      'Cada cliente tiene una factura. Revisa los documentos que recibe el modelo para el cliente A.'),
    choice('filter',t('Retrieval filter','Filtre de recherche','Filtro de búsqueda'),
      [t('Text only','Texte seul','Solo texto'),t('Text + tenant','Texte + client','Texto + cliente')]) +
    '<div class="hint">'+t('Model context','Contexte du modèle','Contexto del modelo')+
    '</div><div class="receipt"><span>A-1 · invoice</span>'+(filter?'':'<span class="bad">B-1 · invoice</span>')+'</div>')
  decision(gate,[[t('Expected','Attendu','Esperado'),'A-1'],[t('Observed','Observé','Observado'),actual.join(', ')]],
    filter ? t('The tenant filter excludes B-1. This test covers one retrieval path.',
      'Le filtre exclut B-1. Ce test couvre uniquement ce chemin de recherche.',
      'El filtro excluye B-1. Solo se prueba esta vía de búsqueda.') :
    t('The project test found B-1 in the context. The hook requests a correction.',
      'Le test du projet détecte B-1 dans le contexte. Le hook demande une correction à l’agent.',
      'La prueba detecta B-1 en el contexto. El hook pide una corrección.'))
  next(filter?t('Remove tenant filter','Retirer le filtre client','Quitar filtro de cliente'):
    t('Filter by tenant','Filtrer par client','Filtrar por cliente'),{filter:1-filter},'review')
  evidence('retrieve.mjs\n\ndocs.filter(d =>\n  '+(filter?'d.tenant === tenant &&\n  ':'')+
    "d.text.includes(query))\n\nassert.deepEqual(ids, ['A-1'])",'npm run try -- --case rag')
}

function payment() {
  const {invoices,perInvoice} = state.values
  const {expected,actual,gate} = payments(state.values)
  page(t('Which payment disappeared?','Quel paiement a disparu ?','¿Qué pago desapareció?'),
    t('Each invoice arrives twice after a timeout. Does the ledger keep one payment per invoice?',
      'Après un délai de réponse dépassé, chaque facture arrive deux fois. Le registre conserve-t-il un paiement par facture ?',
      'Tras un tiempo de espera agotado, cada factura llega dos veces. ¿Se conserva un pago por factura?'),
    choice('invoices',t('Test coverage','Périmètre du test','Cobertura'),['INV-42','INV-42 + INV-43'],1) +
    choice('perInvoice',t('Idempotency key','Clé d’idempotence','Clave de idempotencia'),
      [t('Constant','Constante','Constante'),t('Per invoice','Par facture','Por factura')]) +
    '<div class="receipt"><span>INV-42 × 2</span>'+(invoices===2?'<span>INV-43 × 2</span>':'')+'</div>')
  decision(gate,[[t('Expected','Attendu','Esperado'),expected.join(', ')],[t('Ledger','Registre','Registro'),actual.join(', ')],
    [t('Missing','Manquant','Falta'),gate==='BLOCK'?'INV-43':'—']],
    invoices===1 ? t('The retry is ignored. One invoice cannot show whether the key also discards a different payment.',
      'Le deuxième envoi de INV-42 est ignoré. Une seule facture ne suffit pas pour détecter la perte d’un autre paiement.',
      'Se ignora el reintento. Una sola factura no permite detectar la pérdida de otro pago.') :
    perInvoice ? t('Each invoice has its own key. Both payments appear once in the simulated ledger.',
      'Chaque facture a sa propre clé. Les deux paiements figurent une seule fois dans le registre simulé.',
      'Cada factura tiene su propia clave. Ambos pagos aparecen una vez en el registro simulado.') :
    t('The constant key treats INV-43 as a retry of INV-42. The wider test exposes a missing payment.',
      'Avec une clé constante, INV-43 est traitée comme une relance de INV-42. Le test élargi révèle le paiement manquant.',
      'La clave constante confunde INV-43 con un reintento de INV-42. La prueba ampliada revela el pago perdido.'))
  if (invoices===1) next(t('Add INV-43','Ajouter INV-43','Añadir INV-43'),{invoices:2},'tools')
  else next(perInvoice?t('Use a constant key','Utiliser une clé constante','Usar una clave constante'):
    t('Use one key per invoice','Utiliser une clé par facture','Usar una clave por factura'),{perInvoice:1-perInvoice},'tools')
  evidence('key.mjs\n\nexport default '+(perInvoice?'({invoice}) => invoice':"() => 'fixed'")+
    '\n\nassert.deepEqual(charged, '+JSON.stringify(expected)+')','npm run review')
}

function tool() {
  const {step} = state.values
  const event = retries[step-1]
  page(t('When should retries stop?','Quand arrêter les relances ?','¿Cuándo detener los reintentos?'),
    t('Two requests for INV-42 produced two charges. Follow the three recorded Stop events.',
      'Deux appels pour INV-42 ont entraîné deux débits. Parcourez les trois événements Stop enregistrés.',
      'Dos solicitudes para INV-42 generaron dos cobros. Revisa los tres eventos Stop registrados.'),
    choice('step',t('Stop event','Événement Stop','Evento Stop'),['01','02','03'],1) +
    '<pre>key.mjs\nexport default call =&gt; call.'+event.field+'</pre><p class="hint">'+
    t('Expected one charge for INV-42.','Un seul débit attendu pour INV-42.','Se espera un solo cobro de INV-42.')+'</p>')
  decision(event.gate,[[t('Charges in this test','Débits dans ce test','Cobros en esta prueba'),event.evidence??t('Skipped','Test ignoré','Omitido')],
    [t('npm runs so far','Total de tests npm','Total de pruebas npm'),Math.min(2,step)],
    [t('Stop events','Événements Stop','Eventos Stop'),step]],
    step===3 ? t('This edit matches the first failed attempt. The hook stops the cycle without rerunning npm. The duplicate charge is unresolved.',
      'Le code revient à la première version en échec. Le hook arrête la boucle sans relancer npm. Le double débit reste à corriger.',
      'Se repite el primer cambio fallido. El hook detiene el ciclo sin ejecutar npm de nuevo. El cobro duplicado sigue pendiente.') :
    t('The key changes on each request. The test sees two charges for one invoice and the hook asks for another edit.',
      'La clé change à chaque appel. Le test relève deux débits pour une facture. Le hook demande une correction.',
      'La clave cambia en cada intento. Se detectan dos cobros para una factura. El hook pide una corrección.'))
  next([t('Try the request ID','Essayer l’ID de requête','Probar el ID de solicitud'),
    t('Repeat the first edit','Répéter la première modification','Repetir el primer cambio'),
    t('Replay the trace','Rejouer les événements','Repetir la secuencia')][step-1],{step:step%3+1},'study')
  evidence(retries.slice(0,step).map((e,i) => (i+1)+' · call.'+e.field+' → '+e.gate).join('\n')+
    '\n\nassert.equal(ledger.size, 1)','npm run try -- --case tools')
}

function study() {
  const {agent,task} = state.values
  const rows = group(state.values)
  const faults = [
    t('Signed zero on refunds','Zéro signé sur un remboursement','Cero con signo en reembolsos'),
    t('Years below 100 shifted to the 1900s','Année décalée de 1 900 ans','Años inferiores a 100 desplazados a 1900'),
    t('Offsets after normalization','Décalage après normalisation','Desplazamiento tras normalizar'),
    t('Leading byte order mark removed','Marque d’ordre des octets supprimée','Marca de orden de bytes eliminada'),
    t('Zero replaced by default limit','Limite zéro remplacée par défaut','Cero sustituido por el límite predeterminado'),
    t('Reversed intervals dropped','Intervalles inversés ignorés','Intervalos invertidos descartados')
  ]
  const labels = [t('Original','Original','Original'),t('Fault · smoke','Défaut · court','Fallo · básico'),
    t('Fault · full','Défaut · complet','Fallo · total')]
  const table = '<table><thead><tr><th>#</th><th>'+t('Run','Essai','Prueba')+'</th><th>'+t('Judge','Juge','Juez')+
    '</th><th>npm</th><th>Hook</th></tr></thead><tbody>'+
    rows.map((r,i) => `<tr><td>${r.row}</td><th scope="row">${labels[i]}</th><td>${check(r.judge)}</td><td>${check(r.npm)}</td><td>${r.gate}</td></tr>`).join('')+'</tbody></table>'
  page(t('What did the quick test miss?','Qu’a manqué le test rapide ?','¿Qué pasó por alto la prueba rápida?'),
    t('Compare the same injected fault under two test suites. Row numbers refer to results.json.',
      'Comparez le même défaut injecté avec deux suites de tests. Les numéros correspondent aux observations de results.json.',
      'Compara el mismo fallo introducido con dos conjuntos de pruebas. Los números corresponden a las filas de results.json.'),
    select('agent',t('Agent','Agent','Agente'),agents.map(a=>a[0].toUpperCase()+a.slice(1))) +
    select('task',t('Seeded fault','Défaut injecté','Fallo introducido'),faults) + table)
  decision('',[[t('Smoke tests','Tests rapides','Pruebas rápidas'),'0 / 18'],
    [t('Full suite','Suite complète','Pruebas completas'),'18 / 18'],
    [t('Correction requests','Demandes de correction','Solicitudes de corrección'),'18']],
    t('In row #','À la ligne n° ','En la fila n.º ')+rows[1].row+
    t(', npm passed despite the fault. The hook followed npm. The full suite caught the fault with or without VerifyLoop. All 18 original submissions passed.',
      ', npm valide le code malgré le défaut. Le hook suit npm. Les tests complets détectent le défaut avec ou sans VerifyLoop. Les 18 versions originales ont réussi.',
      ', npm aceptó el fallo. El hook siguió a npm. Las pruebas completas detectaron el fallo con o sin VerifyLoop. Las 18 versiones originales pasaron.'))
  next(t('Next fault','Défaut suivant','Siguiente fallo'),{task:(task+1)%6,agent:task===5?(agent+1)%3:agent},'eval')
  evidence(rows.map(r=>'#'+r.row+' '+r.agent+'/'+r.task+' · '+r.variant+
    '\njudge='+r.judge+' npm='+r.npm+' gate='+r.gate).join('\n'),'npm run review:study','study/results.json')
}

function draw(build=true) {
  const {id} = state
  const active = document.activeElement
  const controlled = el('inputs').contains(active)
  const option = active?.dataset?.value
  const field = active?.dataset?.key
  const render = {eval:policy,rag,review:payment,tools:tool,study}
  render[id](build)
  if (build && controlled) {
    const target = field ? el('inputs').querySelector(`[data-key="${field}"][data-value="${option}"]`) : el(active.id)
    target?.focus({preventScroll:true})
  }
}
function route() {
  state = parse(location.hash)
  const {lang,id} = state
  const wasNav = el('cases').contains(document.activeElement)
  document.documentElement.lang = lang
  el('lang').value = lang
  el('lang').setAttribute('aria-label',t('Language','Langue','Idioma'))
  el('cases').setAttribute('aria-label',t('Examples','Exemples','Ejemplos'))
  el('cases').innerHTML = Object.keys(defaults).map((key,i) => `<a href="${link({lang,id:key})}"
    ${id===key?'aria-current="page"':''}><small aria-hidden="true">0${i+1}</small>${tab(key)}</a>`).join('')
  if (wasNav) el('cases').querySelector('[aria-current]').focus({preventScroll:true})
  set('kind',id==='tools'||id==='study'?t('Recorded data','Données enregistrées','Datos registrados'):t('Simulation','Simulation','Simulación'))
  set('reset',t('Reset','Réinitialiser','Reiniciar'))
  set('share',t('Copy link','Copier le lien','Copiar enlace'))
  set('diffTitle',id==='study'?'results.json':t('Code under review','Code examiné','Código revisado'))
  set('detail',t('Inspect evidence & run locally','Voir les preuves et reproduire en local','Ver pruebas y reproducir en local'))
  set('local',t('Reference scenario','Scénario de référence','Caso de referencia'))
  set('source',t('Inspect source ↗','Consulter la source ↗','Consultar fuente ↗'))
  set('copy',t('Copy commands','Copier les commandes','Copiar comandos'))
  set('limits',t('The browser never runs npm or a model. Commands reproduce the reference cases without custom settings. Use Git 2.31+, Node.js 22.13+ and npm. Each simulation assumes a stable tree and a fresh run.',
    'Le navigateur ne lance ni npm ni modèle. Les commandes rejouent les cas de référence sans reprendre vos réglages. Git 2.31+, Node.js 22.13+ et npm suffisent. La simulation suppose un dépôt stable et un nouvel essai.',
    'El navegador no ejecuta npm ni modelos. Los comandos reproducen los casos de referencia sin tus ajustes. Basta con Git 2.31+, Node.js 22.13+ y npm. La simulación supone un repositorio estable y un nuevo intento.'))
  set('setup',t('Connect your agent ↗','Configurer un agent ↗','Configurar un agente ↗'))
  set('studyGuide',t('Read the study ↗','Consulter l’étude ↗','Consultar el estudio ↗'))
  set('report',t('Report a mismatch on GitHub (public) ↗','Signaler un écart sur GitHub (public) ↗','Informar en GitHub (público) ↗'))
  draw()
}
function update(patch,build=true) {
  Object.assign(state.values,patch)
  history.replaceState(null,'',link(state))
  draw(build)
}
el('inputs').addEventListener('click',event=>{
  const button = event.target.closest('button[data-key]')
  if (button) update({[button.dataset.key]:Number(button.dataset.value)})
})
el('inputs').addEventListener('input',event=>{
  const field = event.target
  if (field.type!=='range') return
  const value = Number(field.value)
  set('v-'+field.id,pct(value))
  field.setAttribute('aria-valuetext',pct(value))
  update({[field.id]:value},false)
})
el('inputs').addEventListener('change',event=>{
  const field = event.target
  if (field.tagName!=='SELECT') return
  update(field.id==='flexible'?{flexible:Number(field.value),min:field.value==='1'?90:70,budget:20}:
    {[field.id]:Number(field.value)})
})
el('lang').onchange = e=>{location.hash = link({...state,lang:e.target.value})}
el('next').onclick = ()=>update(advance)
el('reset').onclick = ()=>update(defaults[state.id])
el('related').onclick = ()=>window.scrollTo(0,0)
async function copy(text) {
  try {
    await navigator.clipboard.writeText(text)
    clearTimeout(timer)
    set('toast',t('Copied','Copié','Copiado'))
    timer = setTimeout(()=>set('toast',''),2200)
  } catch {
    set('label',t('Copy this text','Copiez ce texte','Copia este texto'))
    el('payload').value = text
    el('manual').showModal()
    el('payload').select()
  }
}
el('copy').onclick = ()=>copy(el('cmd').textContent)
el('share').onclick = ()=>copy(location.href.split('#')[0]+link(state))
window.addEventListener('hashchange',route)
route()
