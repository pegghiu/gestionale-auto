// Pagine veicoli di ProMEK: se il gestionale ha chiesto un veicolo in QUESTA scheda del browser, passa la richiesta alla pagina e riporta indietro i dati.
(function(){
  chrome.runtime.sendMessage({ type:'VEI_JOB' }, function(job){
    if(chrome.runtime.lastError || !job) return;
    window.addEventListener('message', function(ev){
      if(ev.source !== window || !ev.data || ev.data.source !== 'pmk-veicolo') return;
      if(ev.data.type === 'VEI_FINE' || ev.data.type === 'VEI_ATTESA' || ev.data.type === 'VEI_ANNULLA')
        chrome.runtime.sendMessage({ type: ev.data.type, dati: ev.data.dati || null }, function(){ void chrome.runtime.lastError; });
    });
    window.postMessage({ source:'pmk-ext', type:'VEI_CERCA', job: job }, location.origin);
  });
})();
