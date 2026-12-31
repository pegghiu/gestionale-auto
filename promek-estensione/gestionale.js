// Gira sulle pagine del gestionale: segnala che il collegamento c'è e passa la scheda all'estensione.
(function(){
  document.documentElement.setAttribute('data-pmk-ext', chrome.runtime.getManifest().version);
  // documento ProMEK appena salvato: numero e data vanno alla pagina, che li scrive sulla scheda
  function passaDoc(pronti){ if(pronti && pronti.length) window.postMessage({ source:'pmk-ext', type:'PMK_DOC', pronti:pronti }, location.origin); }
  chrome.runtime.onMessage.addListener(function(m, s, rispondi){ if(m && m.type === 'PMK_DOC'){ passaDoc(m.pronti); rispondi({ ok:true }); } });
  window.addEventListener('message', function(ev){
    if(ev.source !== window || !ev.data || ev.data.source !== 'pmk-gestionale' || ['PMK_DOC_CHIEDI','PMK_DOC_FATTO'].indexOf(ev.data.type) < 0) return;
    try { chrome.runtime.sendMessage({ type:ev.data.type, id:ev.data.id }, function(r){ if(!chrome.runtime.lastError && ev.data.type === 'PMK_DOC_CHIEDI' && r) passaDoc(r.pronti); }); } catch(e){}
  });
  // veicolo dall'anagrafica ProMEK
  function passa(p){ window.postMessage({ source:'pmk-ext', type:'VEI_PRONTO', pronto:p }, location.origin); }
  chrome.runtime.onMessage.addListener(function(m, s, rispondi){ if(m && m.type === 'VEI_PRONTO'){ passa(m.pronto); rispondi({ ok:true }); }
    if(m && (m.type === 'STO_PASSO' || m.type === 'STO_FINE')){ window.postMessage({ source:'pmk-ext', type:m.type, targa:m.targa, dati:m.dati }, location.origin); rispondi({ ok:true }); } });
  window.addEventListener('message', function(ev){
    if(ev.source !== window || !ev.data || ev.data.source !== 'pmk-gestionale' || ['VEI_APRI','VEI_CHIEDI','VEI_PRESO','STO_APRI'].indexOf(ev.data.type) < 0) return;
    var t = ev.data.type;
    try {
      chrome.runtime.sendMessage({ type:t, job:ev.data.job, targa:ev.data.targa }, function(r){
        var ko = chrome.runtime.lastError;
        if(t === 'VEI_CHIEDI' && !ko && r) passa(r);
        if(t === 'STO_APRI') window.postMessage({ source:'pmk-ext', type:'STO_ESITO', ok: !ko && !!(r && r.ok) }, location.origin);
        if(t === 'VEI_APRI') window.postMessage({ source:'pmk-ext', type:'VEI_ESITO', ok: !ko && !!(r && r.ok) }, location.origin);
      });
    } catch(e){ if(t === 'STO_APRI') window.postMessage({ source:'pmk-ext', type:'STO_ESITO', ok:false }, location.origin); if(t === 'VEI_APRI') window.postMessage({ source:'pmk-ext', type:'VEI_ESITO', ok:false }, location.origin); }
  });
  // scontrini sulla cassa dell'officina
  window.addEventListener('message', function(ev){
    if(ev.source !== window || !ev.data || ev.data.source !== 'pmk-gestionale' || ['SCO_STATO','SCO_EMETTI','SCO_ANNULLA','SCO_LEGGI'].indexOf(ev.data.type) < 0) return;
    var id = ev.data.id, fine = function(r, perso){ window.postMessage({ source:'pmk-ext', type:'SCO_ESITO', id:id, r:r || null, perso:!!perso }, location.origin); };
    try { chrome.runtime.sendMessage({ type:ev.data.type, job:ev.data.job }, function(r){ fine(r, chrome.runtime.lastError); }); }
    catch(e){ fine({ inviato:false, pronta:false, errore:'Il collegamento è stato aggiornato: ricarica la pagina.' }); }
  });
  // cliente nuovo: ricerca in ProMEK e apertura dell'inserimento
  window.addEventListener('message', function(ev){
    if(ev.source !== window || !ev.data || ev.data.source !== 'pmk-gestionale' || ['CLI_CERCA','CLI_APRI'].indexOf(ev.data.type) < 0) return;
    var id = ev.data.id, fine = function(r){ window.postMessage({ source:'pmk-ext', type:'CLI_ESITO', id:id, r:r || { ok:false } }, location.origin); };
    try { chrome.runtime.sendMessage({ type:ev.data.type, job:ev.data.job }, function(r){ fine(chrome.runtime.lastError ? null : r); }); } catch(e){ fine(null); }
  });
  window.addEventListener('message', function(ev){
    if(ev.source !== window || !ev.data || ev.data.source !== 'pmk-gestionale' || ev.data.type !== 'PMK_SCRIVI') return;
    var id = ev.data.id;
    try {
      chrome.runtime.sendMessage({ type:'PMK_APRI', job: ev.data.job }, function(r){
        var ok = !chrome.runtime.lastError && r && r.ok;
        window.postMessage({ source:'pmk-ext', type:'PMK_ESITO', id:id, ok:!!ok }, location.origin);
      });
    } catch(e){
      // estensione aggiornata o ricaricata: serve ricaricare la pagina
      window.postMessage({ source:'pmk-ext', type:'PMK_ESITO', id:id, ok:false, ricarica:true }, location.origin);
    }
  });
})();
