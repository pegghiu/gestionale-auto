// Gira nel nuovo preventivo di ProMEK (con il jQuery della pagina). Su richiesta dell'estensione:
// sceglie il veicolo dalla targa (anagrafica ProMEK, non consuma crediti) e preme "Scegli da GCAT". Il preventivo NON viene salvato.
(function(){
  function aspetta(ms){ return new Promise(function(ok){ setTimeout(ok, ms); }); }
  function errore(t){ window.postMessage({ source:'pmk-gcat', type:'GCAT_ERRORE', errore:t }, location.origin); }
  window.addEventListener('message', async function(ev){
    if(ev.source !== window || !ev.data || ev.data.source !== 'pmk-ext' || ev.data.type !== 'GCAT_AVVIA') return;
    try {
      var $ = window.jQuery; if(!$) return errore('pagina ProMEK non pronta');
      var targa = String(ev.data.targa || '').toUpperCase().replace(/\s+/g, '');
      var $t = $('#targa'); if(!$t.length) return errore('campo targa non trovato su ProMEK');
      $t.val(targa).trigger('input');
      try { $t.autocomplete('search', targa); } catch(e){}
      var $voce = $();
      for(var i = 0; i < 40 && !$voce.length; i++){
        await aspetta(250);
        try { $voce = $t.autocomplete('widget').find('li').filter(function(){ return $(this).text().toUpperCase().replace(/\s+/g, '').indexOf(targa) === 0; }).first(); } catch(e){}
      }
      if(!$voce.length) return errore('veicolo non in anagrafica ProMEK');
      var $clic = $voce.find('div,a').first(); if(!$clic.length) $clic = $voce;
      $clic.trigger('mouseenter').trigger('click');
      await aspetta(1500);
      var b = document.querySelector('#archivi-button');
      if(!b || b.disabled) return errore('bottone GCAT non disponibile su ProMEK');
      b.click();
    } catch(e){ errore('errore su ProMEK: ' + (e && e.message || e)); }
  });
})();
