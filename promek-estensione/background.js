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
var TEMPO_MASSIMO = 75000;   // oltre questo tempo la ricerca si considera fallita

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
  if(!r || !r.id) return;
  job = { id: r.id, targa: r.targa, posizioni: r.posizioni || [], ts: Date.now(), tabId: null };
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
  await rpc('ric_esito', { p_chiave: k, p_id: job.id, p_esito: esito });
}
chrome.alarms.onAlarm.addListener(function(a){ if(a.name === 'gcat') controlla(); });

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
    leggiJob().then(function(job){ rispondi(job && sender.tab && job.tabId === sender.tab.id ? { targa: job.targa, posizioni: job.posizioni } : null); });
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
    chrome.tabs.create(opz, function(){ rispondi({ok:true}); });
  });
  return true; // risposta asincrona
});
