// Gira sul modulo nuovo documento di ProMEK: se c'è una scheda appena inviata dal gestionale la passa al compilatore.
(function(){
  var tipo = /nuovo-fattura/.test(location.pathname) ? 'fattura' : 'dnf';
  if(/\/nuovo-(fattura|dnf)\/\d/.test(location.pathname)) return;      // è la modifica di un documento esistente: non toccare
  // Fattura di noleggio aperta dal Planning Flotta Noleggio: i dati arrivano nell'indirizzo, dopo il cancelletto (non vanno al server di ProMEK)
  var nol = /^#pmk-nol=([A-Za-z0-9_-]+)$/.exec(location.hash || '');
  if(nol){
    var dati = null;
    try { var b = nol[1].replace(/-/g, '+').replace(/_/g, '/'); while(b.length % 4) b += '='; dati = JSON.parse(decodeURIComponent(escape(atob(b)))); } catch(e){}
    try { history.replaceState(null, '', location.pathname + location.search); } catch(e){}     // ricaricando la pagina non si ricompila
    var testo = function(v, n){ return String(v == null ? '' : v).slice(0, n); };
    if(tipo === 'fattura' && dati && dati.origine === 'noleggio' && Array.isArray(dati.righe) && dati.righe.length && dati.righe.length <= 6 && Math.abs(Date.now() - (Number(dati.ts) || 0)) < 15 * 60000){
      var nj = { tipo:'fattura', origine:'noleggio', serie:'-N', numero: testo(dati.rif, 90), cliente_nome: testo(dati.cliente, 120), targa:'', km:'', manodopera:[], totale: Number(dati.totale) || 0,
        ricambi: dati.righe.map(function(r){ return { codice: testo(r.codice, 60), descrizione: testo(r.descrizione, 250), prezzo: Number(r.prezzo) || 0, qty: Number(r.qty) || 0, iva: r.iva == null ? 22 : Number(r.iva) }; }) };
      setTimeout(function(){ window.postMessage({ source:'pmk-ext', type:'PMK_COMPILA', job: nj }, location.origin); }, 700);
    }
    return;
  }
  chrome.storage.local.get('pmk_job', function(d){
    var job = d && d.pmk_job;
    if(!job || job.tipo !== tipo || !job._ts || Date.now() - job._ts > 120000) return;
    chrome.storage.local.remove('pmk_job', function(){
      window.postMessage({ source:'pmk-ext', type:'PMK_COMPILA', job: job }, location.origin);
    });
  });
})();
