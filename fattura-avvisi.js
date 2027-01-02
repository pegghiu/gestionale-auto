/* ============================================================
   AVVISO ERRORI FATTURE ELETTRONICHE (Gianluca, 02/01/2027)
   Compare in tutte le pagine a chi ha l'accesso completo dell'ufficio (Gianluca, Enrico, Ufficio) quando una fattura o una
   nota di credito è scartata, rifiutata, incerta o senza esito. Resta finché non è sistemata; «Tra un'ora» la nasconde solo
   su quel computer. L'elenco lo dà il database (fatture_problemi), aggiornato ogni 15 minuti dalla funzione fattura-controllo.
   Caricato da richieste.js, oppure direttamente nelle pagine che non lo hanno.
   ============================================================ */
(function(){
  if(window.__paFattAvvisi) return; window.__paFattAvvisi = true;
  var CHIAVE = 'pa_fatt_avvisi', OGNI = 3 * 60000, ORA = 3600000, ultimo = 0, leggo = false;
  var TESTI = {
    scartata:['Scartata dallo SdI', 'Non è valida: correggi i dati e rimandala. Numero e data restano gli stessi.'],
    non_partita:['Non partita', 'Ha già il numero ma non è stata inviata. Aprila, correggi se serve e rimandala.'],
    incerta:['Invio da verificare', 'Non si sa se è partita: NON rimandarla. Va controllata su Openapi.'],
    attesa:['Senza esito da più di un giorno', 'Lo SdI non ha ancora risposto: NON rimandarla. Va controllata su Openapi.'],
    controllo:['Il controllo automatico delle fatture non funziona', 'Gli esiti dello SdI potrebbero non essere aggiornati. Apri la pagina Fatture: li rilegge da sola.']
  };
  function sb(){ try { return (typeof _sb !== 'undefined' && _sb) ? _sb : null; } catch(e){ return null; } }
  function esc(s){ return String(s == null ? '' : s).replace(/[&<>"]/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]; }); }
  function eur(n){ return (Number(n) || 0).toLocaleString('it-IT', { minimumFractionDigits:2, maximumFractionDigits:2 }) + ' €'; }
  function gg(d){ return String(d || '').slice(0, 10).split('-').reverse().join('/'); }
  function firma(x){ return (x.id || '') + ':' + x.tipo; }
  function rimandati(){ try { var r = JSON.parse(localStorage.getItem(CHIAVE) || '{}'); Object.keys(r).forEach(function(k){ if(r[k] < Date.now()) delete r[k]; }); return r; } catch(e){ return {}; } }
  function togli(){ var v = document.getElementById('faBox'); if(v) v.remove(); }

  function mostra(tutti){
    var r = rimandati(), l = tutti.filter(function(x){ return TESTI[x.tipo] && !r[firma(x)]; });
    if(!l.length){ togli(); return; }
    var impronta = JSON.stringify(l), v = document.getElementById('faBox');
    if(v && v.dataset.i === impronta) return;            // già a schermo: non si ridisegna
    togli();
    if(!document.getElementById('faCss')){ var st = document.createElement('style'); st.id = 'faCss'; st.textContent =
      '#faBox{position:fixed;top:16px;right:16px;z-index:950;width:min(420px,calc(100vw - 32px));max-height:calc(100vh - 32px);overflow:auto;box-sizing:border-box;background:#FFF;color:#1A1A1A;border:3px solid #B82020;border-radius:10px;box-shadow:0 12px 40px rgba(0,0,0,.35);font:15px/1.45 "Helvetica Neue",Arial,sans-serif;text-align:left}' +
      '#faBox *{box-sizing:border-box}#faBox .fa-t{background:#B82020;color:#FFF;padding:10px 16px;font-weight:700;font-size:16px}#faBox .fa-r{padding:12px 16px;border-bottom:1px solid #DEDAD4}#faBox .fa-s{color:#B82020;font-weight:700}#faBox .fa-m{background:#FBE9E9;border-radius:6px;padding:6px 10px;margin:6px 0;overflow-wrap:anywhere}' +
      '#faBox a,#faBox button{display:inline-block;font:600 15px "Helvetica Neue",Arial,sans-serif;padding:10px 16px;border-radius:6px;min-height:44px;cursor:pointer;text-decoration:none}#faBox a{background:#E85A00;border:1px solid #E85A00;color:#FFF;margin-top:8px}#faBox button{background:#FFF;border:1px solid #C4C0B8;color:#1A1A1A;margin:12px 16px}' +
      '#faBox a:focus-visible,#faBox button:focus-visible{outline:3px solid #1A4FAA;outline-offset:2px}@media print{#faBox{display:none!important}}'; document.head.appendChild(st); }
    var o = document.createElement('div'); o.id = 'faBox'; o.dataset.i = impronta; o.setAttribute('role', 'alert');      // non prende il cursore: chi sta scrivendo continua
    o.innerHTML = '<div class="fa-t">⚠ ' + (l.length === 1 ? 'Problema con una fattura' : l.length + ' problemi con le fatture') + '</div>' + l.map(function(x){
      var t = TESTI[x.tipo];
      return '<div class="fa-r">' + (x.id ? '<b>' + (x.nota ? 'Nota di credito ' : 'Fattura ') + esc(x.numero) + '</b> · ' + esc(x.cliente) + ' · ' + eur(x.totale) + '<br>' : '') + '<span class="fa-s">' + t[0] + '</span>' +
        (x.motivo ? '<div class="fa-m">' + esc(x.motivo) + '</div>' : '<br>') + t[1] + (x.entro ? ' <b>Entro il ' + gg(x.entro) + '.</b>' : '') +
        '<br><a href="fatture.html' + (x.id ? '?apri=' + encodeURIComponent(x.id) : '') + '">' + (x.id ? 'Apri fattura' : 'Apri Fatture') + '</a></div>'; }).join('') + '<button type="button">Ricordamelo tra un’ora</button>';
    o.querySelector('button').onclick = function(){ var k = rimandati(); l.forEach(function(x){ k[firma(x)] = Date.now() + ORA; }); try { localStorage.setItem(CHIAVE, JSON.stringify(k)); } catch(e){} togli(); };
    document.body.appendChild(o);
  }
  async function controlla(){
    var s = sb(); if(!s || leggo || document.hidden || Date.now() - ultimo < 20000) return;
    leggo = true; ultimo = Date.now();
    try {
      var g = await s.auth.getSession();                  // tablet dell'officina: nessun accesso, nessun avviso
      if(g.data && g.data.session){ var r = await s.rpc('fatture_problemi'); if(!r.error && Array.isArray(r.data)) mostra(r.data); }
    } catch(e){}
    leggo = false;
  }
  function avvia(){ setTimeout(controlla, 1500); setInterval(controlla, OGNI); document.addEventListener('visibilitychange', function(){ if(!document.hidden) controlla(); }); }
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', avvia); else avvia();
  window.FattureAvvisi = { mostra:mostra, controlla:function(){ ultimo = 0; return controlla(); } };
})();
