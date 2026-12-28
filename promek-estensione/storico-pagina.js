// Nuovo preventivo di ProMEK > "Storico documenti": cerca la targa in TUTTI gli anni e legge le righe di ogni documento.
// Solo lettura: il preventivo non viene salvato e non si inserisce nessun articolo.
(function(){
  if(window.__pmkStorico) return; window.__pmkStorico = true;
  function pausa(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }
  function manda(type, dati){ window.postMessage({ source:'pmk-storico', type:type, dati:dati }, location.origin); }
  function pulito(t){ return String(t || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); }
  function txt(e){ return e ? e.textContent.trim().replace(/\s+/g, ' ') : ''; }
  function num(t){ t = String(t || '').replace(/[^0-9.,-]/g, ''); if(/,\d{1,2}$/.test(t)) t = t.replace(/\./g, '').replace(',', '.'); else t = t.replace(/,/g, ''); return parseFloat(t) || 0; }
  // aspetta che il corpo della tabella cambi (non dipende dai timer, rallentati nelle schede in secondo piano)
  function cambia(el, max){
    return new Promise(function(ok){
      var t, o = new MutationObserver(function(){ clearTimeout(t); o.disconnect(); ok(true); });
      o.observe(el, { childList:true, subtree:true }); t = setTimeout(function(){ o.disconnect(); ok(false); }, max);
    });
  }
  function righe(tb, targa){
    var tr = [].slice.call(tb.rows), sez = null, out = [], piu = false;
    tr.forEach(function(r){
      if(r.cells.length < 5){                                   // riga descrittiva; "Targa: XX Veicolo: ..." apre la parte di un veicolo
        var t = txt(r), h = t.match(/Targa:\s*([A-Z0-9 ]+?)\s*(?:Veicolo:|Km:|$)/i);
        if(h){ sez = pulito(h[1]); if(sez !== targa) piu = true; } else if(t && (sez === null || sez === targa)) out.push({ testo:t.slice(0, 300) });
        return;
      }
      if(sez !== null && sez !== targa) return;                 // fattura con più veicoli: le righe degli altri si saltano
      var c = [].slice.call(r.cells), d = c.findIndex(function(x){ return /(^| )descrizione( |$)/.test(x.className) && !/d-lg-none/.test(x.className); });
      if(d < 0) d = 1;
      out.push({ codice: d > 0 ? txt(c[d-1]) : '', descrizione: txt(c[d]), prezzo: num(txt(c[d+1])), qty: num(txt(c[d+2])), sconto: txt(c[d+3]), imponibile: num(txt(c[d+4])), totale: num(txt(c[d+6])) });
    });
    return { righe: out, altri_veicoli: piu };
  }
  async function leggi(targa){
    var $ = window.jQuery, t0 = Date.now();
    var m = document.querySelector('#modal-storico-documenti'), m1 = document.querySelector('#modal-storico-documenti1');
    var b = m && m.querySelector('.cerca-button'), tb = m && m.querySelector('tbody.table-rows');
    if(!$ || !m1 || !b || !tb) throw new Error('finestra "Storico documenti" non trovata su ProMEK');
    while(Date.now() - t0 < 10000 && !$('#targa').data('ui-autocomplete')) await pausa(200);
    function campo(n, v){ var e = m.querySelector('[name="' + n + '"]'); if(!e) throw new Error('campo ' + n + ' non trovato'); e.value = v; $(e).trigger('input').trigger('change'); }
    campo('nominativo', ''); campo('gcat_tipologia', ''); campo('tipo_documento', ''); campo('targa', targa);
    campo('anno', '');                                          // anno = Tutti
    if(m.querySelector('[name="anno"]').value !== '') throw new Error('anno "Tutti" non disponibile');
    var att = cambia(tb, 12000); b.click(); if(!(await att)) throw new Error('la ricerca dello storico non ha risposto');
    await pausa(500); while($.active > 0 && Date.now() - t0 < 40000) await pausa(200);
    var elenco = [].slice.call(m.querySelectorAll('tbody.table-rows tr.row-model')).filter(function(r){ return pulito(txt(r.querySelector('.targa'))) === targa; }), docs = [];
    manda('STO_PASSO', { fatti:0, totale:elenco.length });
    for(var i = 0; i < elenco.length; i++){
      var r = elenco[i], c1 = m1.querySelector('tbody.table-rows'), g = function(k){ return txt(r.querySelector('.' + k)); };
      var d = { numero:g('numero'), data:g('data'), tipo:g('tipo'), nominativo:g('nominativo'), modello:g('modello'), km:g('km'), righe:[] };
      c1.innerHTML = '';                                        // così non si leggono mai le righe del documento precedente
      await pausa(0);
      var arrivo = cambia(c1, 10000); r.querySelector('.vedi-button').click();
      if(await arrivo){ await pausa(150); Object.assign(d, righe(c1, targa)); } else d.non_letto = true;
      docs.push(d); manda('STO_PASSO', { fatti:i + 1, totale:elenco.length });
    }
    return docs;
  }
  window.addEventListener('message', function(ev){
    if(ev.source !== window || !ev.data || ev.data.source !== 'pmk-ext' || ev.data.type !== 'STO_LEGGI') return;
    leggi(ev.data.targa).then(function(d){ manda('STO_FINE', { ok:true, documenti:d }); }, function(e){ manda('STO_FINE', { ok:false, errore:String(e && e.message || e) }); });
  });
  window.__pmkStoricoLeggi = leggi;
})();
