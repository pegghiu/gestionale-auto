// Riceve la scheda dal gestionale, la tiene da parte e apre il modulo giusto di ProMEK.
var PAGINE = {
  fattura: 'https://app.promekevolution.it/documenti-fiscali/nuovo-fattura',
  dnf:     'https://app.promekevolution.it/documenti-fiscali/nuovo-dnf'
};
chrome.runtime.onMessage.addListener(function(msg, sender, rispondi){
  if(!msg || msg.type !== 'PMK_APRI' || !msg.job || !PAGINE[msg.job.tipo]){ rispondi({ok:false}); return; }
  var job = msg.job; job._ts = Date.now();
  chrome.storage.local.set({ pmk_job: job }, function(){
    var opz = { url: PAGINE[job.tipo] };
    if(sender.tab){ opz.index = sender.tab.index + 1; opz.windowId = sender.tab.windowId; }
    chrome.tabs.create(opz, function(){ rispondi({ok:true}); });
  });
  return true; // risposta asincrona
});
