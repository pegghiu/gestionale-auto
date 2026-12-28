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

chrome.runtime.onMessage.addListener(function(msg, sender, rispondi){
  if(!msg) return;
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
