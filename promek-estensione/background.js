importScripts('cassa.js');
// 1) Riceve la scheda dal gestionale, la tiene da parte e apre il modulo giusto di ProMEK.
var PAGINE = {
  fattura: 'https://app.promekevolution.it/documenti-fiscali/nuovo-fattura',
  dnf:     'https://app.promekevolution.it/documenti-fiscali/nuovo-dnf'
};

// 2) Richieste ricambi con pastiglie: ogni 30 secondi chiede al gestionale se c'è una targa da cercare su GCAT.
//    Apre un preventivo di ProMEK in una scheda in secondo piano (NON lo salva), passa a GCAT, legge i codici Brembo e chiude la scheda.
var SB = 'https://iztrrgqkzsovorcmixum.supabase.co/rest/v1/rpc/';
var ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Iml6dHJyZ3FrenNvdm9yY21peHVtIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzQyMDI3NzMsImV4cCI6MjA4OTc3ODc3M30.3IyUCDpFs9x_iSi5C4asodt5_O3F_cwgdb3eBkoQh3U';
var PREVENTIVO = 'https://app.promekevolution.it/documenti-lavoro/nuovo-preventivo';
var TEMPO_MASSIMO = 110000;   // oltre questo tempo la ricerca si considera fallita

function avviaSveglia(){ chrome.alarms.create('gcat', { periodInMinutes: 0.5 }); }
chrome.runtime.onInstalled.addListener(avviaSveglia);
chrome.runtime.onStartup.addListener(avviaSveglia);

function leggiJob(){ return new Promise(function(ok){ chrome.storage.local.get('gcat_job', function(d){ ok(d && d.gcat_job || null); }); }); }
function scriviJob(j){ return new Promise(function(ok){ if(j) chrome.storage.local.set({ gcat_job: j }, ok); else chrome.storage.local.remove('gcat_job', ok); }); }
var _chiave = null;
function chiave(){
  if(_chiave) return Promise.resolve(_chiave);
  return fetch(chrome.runtime.getURL('chiave.json')).then(function(r){ return r.json(); }).then(function(j){ _chiave = j.chiave; return _chiave; }).catch(function(){ return null; });
}
function rpc(fn, corpo){
  return fetch(SB + fn, { method:'POST', headers:{ 'Content-Type':'application/json', 'apikey':ANON, 'Authorization':'Bearer ' + ANON }, body: JSON.stringify(corpo) })
    .then(function(r){ return r.ok ? r.json() : null; }).catch(function(){ return null; });
}

async function controlla(){
  var job = await leggiJob();
  if(job){
    if(Date.now() - job.ts < TEMPO_MASSIMO) return;                       // ricerca in corso
    await chiudi(job, { ok:false, errore:'ProMEK non ha risposto in tempo: controllare che sia collegato' });
  }
  var k = await chiave(); if(!k) return;                                   // su questo PC la chiave non c'è: non fa nulla
  var r = await rpc('ric_prendi', { p_chiave: k });
  if(r && r.id) job = { id: r.id, targa: r.targa, posizioni: r.posizioni || [], ts: Date.now(), tabId: null };
  else {                                                                   // nessuna richiesta ricambi: intervalli di servizio dei veicoli entrati
    r = await rpc('ints_prendi', { p_chiave: k });
    if(!r || !r.targa) return;
    job = { tipo: 'intervalli', targa: r.targa, ts: Date.now(), tabId: null };
  }
  await scriviJob(job);
  chrome.tabs.create({ url: PREVENTIVO, active: false }, async function(tab){
    if(chrome.runtime.lastError || !tab){ await chiudi(job, { ok:false, errore:'Chrome non ha aperto ProMEK' }); return; }
    job.tabId = tab.id; await scriviJob(job);
  });
}
async function chiudi(job, esito){
  await scriviJob(null);
  if(job.tabId != null){ try { chrome.tabs.remove(job.tabId, function(){ void chrome.runtime.lastError; }); } catch(e){} }
  var k = await chiave(); if(!k) return;
  if(job.tipo === 'intervalli') await rpc('ints_esito', { p_chiave: k, p_targa: job.targa, p_esito: esito });
  else await rpc('ric_esito', { p_chiave: k, p_id: job.id, p_esito: esito });
}
chrome.alarms.onAlarm.addListener(function(a){ if(a.name === 'gcat'){ controlla(); pmkControlla(); } });

// se la scheda della ricerca finisce fuori da ProMEK / GCAT (es. pagina di accesso), la ricerca è fallita
chrome.tabs.onUpdated.addListener(async function(tabId, info){
  if(!info.url || info.url.indexOf('http') !== 0) return;
  var job = await leggiJob(); if(!job || job.tabId !== tabId) return;
  var u = info.url;
  if(u.indexOf(PREVENTIVO) === 0 || u.indexOf('https://gcat.promekevolution.it/') === 0) return;
  await chiudi(job, { ok:false, errore:'ProMEK non è collegato su questo PC' });
});
chrome.tabs.onRemoved.addListener(async function(tabId){
  var job = await leggiJob(); if(!job || job.tabId !== tabId) return;
  job.tabId = null; await chiudi(job, { ok:false, errore:'la scheda della ricerca è stata chiusa' });
});

// 3) Veicolo della scheda: cercato nell'anagrafica ProMEK, i dati tornano alla scheda che li ha chiesti.
//    vei_job = richiesta in corso; vei_pronti = dati pronti, tenuti finché il gestionale non conferma di averli presi.
var VEI_TEMPO = 30 * 60000;
function prendi(k){ return new Promise(function(ok){ chrome.storage.local.get(k, function(d){ ok(d && d[k] || null); }); }); }
function metti(k, v){ return new Promise(function(ok){ var o = {}; o[k] = v; if(v == null) chrome.storage.local.remove(k, ok); else chrome.storage.local.set(o, ok); }); }
async function veiJob(tab){ var j = await prendi('vei_job'); return j && tab && j.tabId === tab.id && Date.now() - j.ts < VEI_TEMPO ? j : null; }
async function veiConsegna(j, dati){
  await metti('vei_job', null);
  var p = { schedaId: j.schedaId, clienteId: j.clienteId, targa: j.targa, dati: dati, ts: Date.now() };
  await metti('vei_pronti', p);
  chrome.tabs.sendMessage(j.gestTab, { type:'VEI_PRONTO', pronto: p }, function(){
    if(chrome.runtime.lastError) return;                               // scheda chiusa: i dati aspettano la prossima apertura
    chrome.tabs.update(j.gestTab, { active: true }, function(){ void chrome.runtime.lastError; });
    if(dati.gia_presente) chrome.tabs.remove(j.tabId, function(){ void chrome.runtime.lastError; });
  });
}
// salvataggio riuscito = dopo «Salva» ProMEK lascia il modulo di inserimento
chrome.tabs.onUpdated.addListener(async function(tabId, info){
  if(!info.url || info.url.indexOf('https://app.promekevolution.it/') !== 0) return;
  var j = await veiJob({ id: tabId });
  if(!j || !j.attesa || Date.now() - j.attesaTs > 60000 || /\/anagrafiche\/nuovo-veicolo\/?$/.test(info.url.split('?')[0])) return;
  await veiConsegna(j, j.attesa);
});

// Clienti in ProMEK per nome, codice fiscale o partita IVA: solo i dati che servono alla maschera del gestionale
async function cliCerca(c){
  var visti = {}, out = [], B = 'https://app.promekevolution.it/anagrafiche/api/clienti';
  async function leggi(u){
    var r = await fetch(u, { credentials:'include', headers:{ 'X-Requested-With':'XMLHttpRequest', 'Accept':'application/json' } });
    if(!r.ok || r.redirected) throw new Error('ProMEK non collegato');
    return r.json();
  }
  async function perNome(n){ var j = await leggi(B + '/autocomplete?' + new URLSearchParams([['fields[]','nominativo'],['nominativo',n],['escludi_archiviato','1']])); return (Array.isArray(j) ? j : []).map(function(i){ return i.cliente || i; }); }
  function metti(k){
    var a = k.indirizzo1 || {}; if(!k.id || visti[k.id]) return; visti[k.id] = 1;
    out.push({ id:k.id, tipo: Number(k.tipi_anagrafiche_id) === 1 ? 'b2c' : 'b2b', ragione_sociale:k.ragione_sociale || '', cognome:k.cognome || '', nome:k.nome || '', cf:k.codice_fiscale || '', piva:k.partita_iva || '',
      telefono:k.telefono || '', cellulare:k.cellulare || '', email:k.email || '', indirizzo:a.indirizzo || '', cap:a.cap || '', comune:a.localita || k.localita || '', provincia:a.provincia || '' });
  }
  // per codice l'elenco dà solo i dati brevi: quelli completi si prendono poi cercando il nome
  async function perCodice(campo, v){
    if(!v) return;
    var j = await leggi(B + '?' + new URLSearchParams([['page','1'],[campo, v]])), righe = (j && Array.isArray(j.data) ? j.data : []).slice(0, 3);
    for(var i = 0; i < righe.length; i++){
      var r = righe[i], pieno = (await perNome(r.nominativo || r.ragione_sociale || r.cognome)).filter(function(k){ return k.id === r.id; })[0];
      if(pieno && String(pieno[campo] || '').toUpperCase().trim() !== v) continue;        // corrispondenza solo parziale
      metti(pieno || r);
    }
  }
  await perCodice('codice_fiscale', c.cf); await perCodice('partita_iva', c.piva);
  if(c.nominativo) (await perNome(c.nominativo)).forEach(metti);
  return out.slice(0, 20);
}

chrome.runtime.onMessage.addListener(function(msg, sender, rispondi){
  if(!msg) return;
  if(String(msg.type).indexOf('SCO_') === 0) return;                             // risponde il blocco 5, in fondo
  if(msg.type === 'PMK_DOC_CHIEDI' || msg.type === 'PMK_DOC_FATTO') return;      // risponde il blocco 4, in fondo
  // --- veicolo ---
  if(msg.type === 'VEI_APRI' && msg.job && sender.tab){
    var nj = { targa: msg.job.targa, schedaId: msg.job.schedaId, clienteId: msg.job.clienteId || null, cliente: msg.job.cliente || null, gestTab: sender.tab.id, ts: Date.now() };
    chrome.tabs.create({ url: 'about:blank', index: sender.tab.index + 1, windowId: sender.tab.windowId }, async function(t){
      if(chrome.runtime.lastError || !t){ rispondi({ ok:false }); return; }
      nj.tabId = t.id; await metti('vei_job', nj);
      chrome.tabs.update(t.id, { url: PREVENTIVO }, function(){ rispondi({ ok:!chrome.runtime.lastError }); });
    });
    return true;
  }
  // --- storico documenti di un veicolo: letto in una scheda in secondo piano, che poi si chiude ---
  if(msg.type === 'STO_APRI' && msg.job && sender.tab){
    prendi('sto_job').then(function(vecchio){
      if(vecchio && vecchio.tabId) chrome.tabs.remove(vecchio.tabId, function(){ void chrome.runtime.lastError; });
      chrome.tabs.create({ url: 'about:blank', active: false, index: sender.tab.index + 1, windowId: sender.tab.windowId }, async function(t){
        if(chrome.runtime.lastError || !t){ rispondi({ ok:false }); return; }
        await metti('sto_job', { targa: msg.job.targa, gestTab: sender.tab.id, tabId: t.id, ts: Date.now() });
        chrome.tabs.update(t.id, { url: PREVENTIVO }, function(){ rispondi({ ok:!chrome.runtime.lastError }); });
      });
    });
    return true;
  }
  if(msg.type === 'STO_JOB' || msg.type === 'STO_PASSO' || msg.type === 'STO_FINE'){
    prendi('sto_job').then(async function(j){
      if(!j || !sender.tab || j.tabId !== sender.tab.id || Date.now() - j.ts > 600000){ rispondi(null); return; }
      if(msg.type === 'STO_JOB'){ rispondi({ targa: j.targa }); return; }
      chrome.tabs.sendMessage(j.gestTab, { type: msg.type, targa: j.targa, dati: msg.dati }, function(){ void chrome.runtime.lastError; });
      if(msg.type === 'STO_FINE'){ await metti('sto_job', null); chrome.tabs.remove(j.tabId, function(){ void chrome.runtime.lastError; }); }
      rispondi({ ok:true });
    });
    return true;
  }
  // --- cliente nuovo dalla scheda: prima si cerca in ProMEK (sola lettura), poi si apre l'inserimento già compilato ---
  if(msg.type === 'CLI_CERCA' && msg.job){ cliCerca(msg.job).then(function(l){ rispondi({ ok:true, clienti:l }); }, function(e){ rispondi({ ok:false, errore:String(e && e.message || e) }); }); return true; }
  if(msg.type === 'CLI_APRI' && msg.job && sender.tab){
    chrome.tabs.create({ url: 'about:blank', index: sender.tab.index + 1, windowId: sender.tab.windowId }, async function(t){
      if(chrome.runtime.lastError || !t){ rispondi({ ok:false }); return; }
      await metti('cli_job', { cliente: msg.job, tabId: t.id, ts: Date.now() });
      chrome.tabs.update(t.id, { url: 'https://app.promekevolution.it/anagrafiche/nuovo-cliente' }, function(){ rispondi({ ok:!chrome.runtime.lastError }); });
    });
    return true;
  }
  if(msg.type === 'CLI_JOB'){      // una volta sola: ricaricando la pagina non si ricompila
    prendi('cli_job').then(async function(j){ var mio = j && sender.tab && j.tabId === sender.tab.id && Date.now() - j.ts < VEI_TEMPO; if(mio) await metti('cli_job', null); rispondi(mio ? j.cliente : null); });
    return true;
  }
  if(msg.type === 'VEI_JOB'){ veiJob(sender.tab).then(function(j){ rispondi(j ? { targa: j.targa, cliente: j.cliente } : null); }); return true; }
  if(msg.type === 'VEI_ATTESA' || msg.type === 'VEI_ANNULLA'){
    veiJob(sender.tab).then(async function(j){ if(j){ j.attesa = msg.type === 'VEI_ATTESA' ? msg.dati : null; j.attesaTs = Date.now(); await metti('vei_job', j); } rispondi({ ok:true }); });
    return true;
  }
  if(msg.type === 'VEI_FINE'){
    veiJob(sender.tab).then(async function(j){ if(j && msg.dati && msg.dati.targa === j.targa) await veiConsegna(j, msg.dati); rispondi({ ok:true }); });
    return true;
  }
  if(msg.type === 'VEI_CHIEDI'){ prendi('vei_pronti').then(function(p){ rispondi(p && Date.now() - p.ts < 86400000 ? p : null); }); return true; }
  if(msg.type === 'VEI_PRESO'){ prendi('vei_pronti').then(async function(p){ if(p && p.targa === msg.targa) await metti('vei_pronti', null); rispondi({ ok:true }); }); return true; }
  // --- GCAT ---
  if(msg.type === 'GCAT_JOB'){
    leggiJob().then(function(job){ rispondi(job && sender.tab && job.tabId === sender.tab.id ? { targa: job.targa, posizioni: job.posizioni, tipo: job.tipo || '' } : null); });
    return true;
  }
  if(msg.type === 'GCAT_FINE'){
    leggiJob().then(async function(job){
      if(job && sender.tab && job.tabId === sender.tab.id){ await chiudi(job, msg.esito || { ok:false, errore:'esito mancante' }); controlla(); }
      rispondi({ ok:true });
    });
    return true;
  }
  // --- Scrivi su ProMEK ---
  if(msg.type !== 'PMK_APRI' || !msg.job || !PAGINE[msg.job.tipo]){ rispondi({ok:false}); return; }
  var job = msg.job; job._ts = Date.now();
  chrome.storage.local.set({ pmk_job: job }, function(){
    var opz = { url: PAGINE[job.tipo] };
    if(sender.tab){ opz.index = sender.tab.index + 1; opz.windowId = sender.tab.windowId; }
    chrome.tabs.create(opz, function(tab){ rispondi({ok:true}); if(!chrome.runtime.lastError && tab) pmkAspetta(job, tab.id); });
  });
  return true; // risposta asincrona
});

// 4) Documento salvato in ProMEK: numero e data tornano subito sulla scheda del gestionale.
//    Solo letture su ProMEK (l'elenco dei documenti). pmk_attese = documenti aperti dal gestionale e non ancora visti salvati;
//    pmk_doc_pronti = numeri letti, tenuti finché una pagina del gestionale non conferma di averli scritti sulla scheda.
var PMK_ELENCO = { fattura:'https://app.promekevolution.it/documenti-fiscali/api/fatture?page=1', dnf:'https://app.promekevolution.it/documenti-fiscali/api/dnf?page=1' };
var PMK_ATTESA_MAX = 90 * 60000, PMK_PRONTI_MAX = 7 * 86400000;
var GESTIONALE = 'https://pegghiu.github.io/gestionale-auto/*';
async function pmkElenco(tipo){
  try {
    var r = await fetch(PMK_ELENCO[tipo], { credentials:'include', headers:{ 'X-Requested-With':'XMLHttpRequest', 'Accept':'application/json' } });
    if(!r.ok || r.redirected) return null;
    var j = await r.json();
    return j && Array.isArray(j.data) ? j.data : null;
  } catch(e){ return null; }
}
function pmkTarga(t){ return String(t || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); }
async function pmkAspetta(job, tabId){
  if(!job.scheda_id) return;
  var elenco = await pmkElenco(job.tipo);
  if(!elenco) return;                                  // senza punto di partenza non si indovina: ci pensa il controllo serale
  var base = elenco.reduce(function(m, d){ return Math.max(m, Number(d.id) || 0); }, 0);
  var att = (await prendi('pmk_attese')) || [];
  att = att.filter(function(a){ return Date.now() - a.ts < PMK_ATTESA_MAX && a.schedaId !== job.scheda_id; });
  att.push({ schedaId: job.scheda_id, numero: job.numero, tipo: job.tipo, targa: pmkTarga(job.targa), totale: Number(job.arrotonda || job.totale) || 0, base: base, tabId: tabId, ts: Date.now() });
  await metti('pmk_attese', att);
}
var _pmkInCorso = false;
async function pmkControlla(){
  if(_pmkInCorso) return; _pmkInCorso = true;
  try {
    var att = ((await prendi('pmk_attese')) || []).filter(function(a){ return Date.now() - a.ts < PMK_ATTESA_MAX; });
    var restano = [], nuovi = [], elenchi = {};
    for(var i = 0; i < att.length; i++){
      var a = att[i];
      if(!(a.tipo in elenchi)) elenchi[a.tipo] = await pmkElenco(a.tipo);
      var el = elenchi[a.tipo];
      if(!el){ restano.push(a); continue; }
      var dopo = el.filter(function(d){ return Number(d.id) > a.base; });
      var perTarga = a.targa.length >= 4 ? dopo.filter(function(d){ return pmkTarga(d.cliente && d.cliente.veicolo && d.cliente.veicolo.targa) === a.targa; }) : [];
      var perTotale = function(l){ return l.filter(function(d){ return Math.abs((parseFloat(d.totale) || 0) - a.totale) <= 0.02; }); };
      var scelti = perTarga.length > 1 ? perTotale(perTarga) : perTarga;
      if(!perTarga.length && a.totale > 0) scelti = perTotale(dopo);          // cliente scelto a mano, senza veicolo: vale il totale
      if(scelti.length !== 1){ restano.push(a); continue; }
      var d = scelti[0], g = String(d.data || '').split('/');
      if(g.length !== 3){ restano.push(a); continue; }
      var num = String(d.numerazione == null ? '' : d.numerazione).replace(/\s+/g, '');
      if(!num){ restano.push(a); continue; }
      var doc = a.tipo === 'fattura' ? 'Fattura ' + num : 'DNF ' + num + (String(d.tipo_ricevuta || '').toLowerCase() === 'sf' ? ' SF' : '');
      nuovi.push({ id: 'd' + d.id + '-' + a.schedaId, schedaId: a.schedaId, numero: a.numero, doc: doc, data: g[2] + '-' + g[1] + '-' + g[0], ts: Date.now() });
    }
    await metti('pmk_attese', restano.length ? restano : null);
    if(nuovi.length){
      var pr = ((await prendi('pmk_doc_pronti')) || []).filter(function(p){ return Date.now() - p.ts < PMK_PRONTI_MAX && !nuovi.some(function(n){ return n.id === p.id; }); });
      await metti('pmk_doc_pronti', pr.concat(nuovi));
    }
    await pmkConsegna();
  } finally { _pmkInCorso = false; }
}
async function pmkPronti(){ return ((await prendi('pmk_doc_pronti')) || []).filter(function(p){ return Date.now() - p.ts < PMK_PRONTI_MAX; }); }
async function pmkConsegna(){
  var pr = await pmkPronti(); if(!pr.length) return;
  chrome.tabs.query({ url: GESTIONALE }, function(tabs){
    if(chrome.runtime.lastError || !tabs) return;
    tabs.forEach(function(t){ chrome.tabs.sendMessage(t.id, { type:'PMK_DOC', pronti: pr }, function(){ void chrome.runtime.lastError; }); });
  });
}
// «Salva e continua» fa lasciare il modulo di inserimento: è il momento di guardare l'elenco (anche quando la scheda viene chiusa)
async function pmkMia(tabId){ return ((await prendi('pmk_attese')) || []).some(function(a){ return a.tabId === tabId; }); }
chrome.tabs.onUpdated.addListener(async function(tabId, info){
  if(!info.url && info.status !== 'complete') return;
  if(await pmkMia(tabId)) setTimeout(pmkControlla, 1500);
});
chrome.tabs.onRemoved.addListener(async function(tabId){ if(await pmkMia(tabId)) pmkControlla(); });
chrome.runtime.onMessage.addListener(function(msg, sender, rispondi){
  if(!msg || (msg.type !== 'PMK_DOC_CHIEDI' && msg.type !== 'PMK_DOC_FATTO')) return;
  if(msg.type === 'PMK_DOC_CHIEDI'){ pmkPronti().then(function(pr){ rispondi({ pronti: pr }); pmkControlla(); }); return true; }
  pmkPronti().then(async function(pr){ pr = pr.filter(function(p){ return p.id !== msg.id; }); await metti('pmk_doc_pronti', pr.length ? pr : null); rispondi({ ok:true }); });
  return true;
});

// 5) Scontrini sulla cassa dell'officina (vedi cassa.js). sco_esiti = ultimi esiti, così una pagina chiusa a metà li ritrova.
var SCO_MEMORIA = {
  leggi: async function(k){ var m = (await prendi('sco_esiti')) || {}; return m[k] || null; },
  scrivi: async function(k, v){
    var m = (await prendi('sco_esiti')) || {}, limite = Date.now() - 60 * 86400000;
    v.ts = v.ts || Date.now(); m[k] = v;
    Object.keys(m).forEach(function(x){ if((m[x].ts || 0) < limite) delete m[x]; });
    await metti('sco_esiti', m);
  }
};
chrome.runtime.onMessage.addListener(function(msg, sender, rispondi){
  if(!msg || String(msg.type).indexOf('SCO_') !== 0) return;
  if(!sender.tab || String(sender.url || '').indexOf('https://pegghiu.github.io/gestionale-auto/') !== 0){ rispondi(null); return; }
  var fine = function(p){ p.then(rispondi, function(e){ rispondi({ inviato:true, ok:false, errore:'Errore del collegamento: ' + (e && e.message || e) }); }); return true; };
  if(msg.type === 'SCO_STATO') return fine(cassaStato());
  if(msg.type === 'SCO_LEGGI') return fine(SCO_MEMORIA.leggi(msg.job && msg.job.chiave));
  if(msg.type === 'SCO_EMETTI') return fine(cassaLavora('vendita', msg.job, SCO_MEMORIA));
  if(msg.type === 'SCO_ANNULLA') return fine(cassaLavora('annullo', msg.job, SCO_MEMORIA));
  rispondi(null);
});
