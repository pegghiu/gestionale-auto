// Gira sulle pagine del gestionale: segnala che il collegamento c'è e passa la scheda all'estensione.
(function(){
  document.documentElement.setAttribute('data-pmk-ext', chrome.runtime.getManifest().version);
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
