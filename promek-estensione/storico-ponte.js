// Storico documenti: passa la targa alla pagina solo nella scheda aperta dall'estensione e riporta indietro quello che legge.
(function(){
  if(/\/nuovo-preventivo\/\d/.test(location.pathname)) return;
  chrome.runtime.sendMessage({ type:'STO_JOB' }, function(job){
    if(chrome.runtime.lastError || !job) return;
    window.addEventListener('message', function(ev){
      if(ev.source !== window || !ev.data || ev.data.source !== 'pmk-storico' || ['STO_PASSO','STO_FINE'].indexOf(ev.data.type) < 0) return;
      chrome.runtime.sendMessage({ type: ev.data.type, dati: ev.data.dati }, function(){ void chrome.runtime.lastError; });
    });
    window.postMessage({ source:'pmk-ext', type:'STO_LEGGI', targa: job.targa }, location.origin);
  });
})();
