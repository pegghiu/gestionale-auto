// Gira sul modulo nuovo documento di ProMEK: se c'è una scheda appena inviata dal gestionale la passa al compilatore.
(function(){
  var tipo = /nuovo-fattura/.test(location.pathname) ? 'fattura' : 'dnf';
  if(/\/nuovo-(fattura|dnf)\/\d/.test(location.pathname)) return;      // è la modifica di un documento esistente: non toccare
  chrome.storage.local.get('pmk_job', function(d){
    var job = d && d.pmk_job;
    if(!job || job.tipo !== tipo || !job._ts || Date.now() - job._ts > 120000) return;
    chrome.storage.local.remove('pmk_job', function(){
      window.postMessage({ source:'pmk-ext', type:'PMK_COMPILA', job: job }, location.origin);
    });
  });
})();
