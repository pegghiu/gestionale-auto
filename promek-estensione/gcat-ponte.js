// Gira sul nuovo preventivo di ProMEK. Fa qualcosa SOLO nella scheda aperta dall'estensione per una ricerca pastiglie:
// passa la targa a gcat-avvia.js e riporta all'estensione un eventuale errore.
(function(){
  if(/\/nuovo-preventivo\/\d/.test(location.pathname)) return;           // è la modifica di un preventivo esistente: non toccare
  window.addEventListener('message', function(ev){
    if(ev.source !== window || !ev.data || ev.data.source !== 'pmk-gcat' || ev.data.type !== 'GCAT_ERRORE') return;
    try { chrome.runtime.sendMessage({ type:'GCAT_FINE', esito:{ ok:false, errore: String(ev.data.errore || 'errore su ProMEK') } }); } catch(e){}
  });
  try {
    chrome.runtime.sendMessage({ type:'GCAT_JOB' }, function(job){
      if(chrome.runtime.lastError || !job) return;
      window.postMessage({ source:'pmk-ext', type:'GCAT_AVVIA', targa: job.targa }, location.origin);
    });
  } catch(e){}
})();
