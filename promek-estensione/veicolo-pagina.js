// Veicolo richiesto dalla scheda del gestionale.
// 1) nuovo preventivo: cerca la targa (gratis, il preventivo non si salva). Se c'è apre la sua pagina, legge i dati e li riporta. Non salva nulla.
// 2) se non c'è: apre "Inserimento veicolo" con cliente e targa già scritti. "Ricerca targa (costo 15 punti)" e "Salva" li preme la persona;
//    quando il salvataggio va a buon fine i dati tornano da soli nella scheda.
(function(){
  if(window.__pmkVeicolo) return; window.__pmkVeicolo = true;
  var $ = window.jQuery;
  function pausa(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }
  function pulito(t){ return String(t || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); }
  function esc(s){ return String(s == null ? '' : s).replace(/[&<>"]/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]; }); }
  function manda(type, dati){ window.postMessage({ source:'pmk-veicolo', type:type, dati:dati }, location.origin); }
  var barraEl;
  function barra(html, colore){
    if(!barraEl){ barraEl = document.createElement('div'); barraEl.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:99999;padding:12px 18px;color:#FFF;font:15px/1.45 Arial,sans-serif;box-shadow:0 -4px 18px rgba(0,0,0,.3)'; document.body.appendChild(barraEl); }
    barraEl.style.background = colore || '#1A1A1A'; barraEl.innerHTML = html;
  }
  function campo(n){ return document.querySelector('#form [name="' + n + '"]'); }
  function valore(n){ var e = campo(n); return e ? String(e.value || '').trim() : ''; }
  function scelta(n){ var e = campo(n); return e && e.value ? ((e.selectedOptions[0] || {}).text || '').trim().replace(/\s+/g, ' ') : ''; }

  function leggi(){
    var v = scelta('gcat_versione_id'), cod = (v.match(/\(([A-Z0-9][A-Z0-9 .,\/-]*)\)\s*$/i) || [])[1] || '';
    var d = valore('immatricolazione').match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    return { targa: pulito(valore('targa')), telaio: valore('telaio').toUpperCase(), marca: scelta('gcat_marca_id'), modello: scelta('gcat_modello_id'),
      versione: v.replace(/\s*\((Da|A) \d{4}.*$/, '').trim() || valore('altro'), motore: cod || scelta('gcat_motore'),
      data_immatricolazione: d ? d[3] + '-' + d[2] + '-' + d[1] : '', cliente: valore('nominativo') };
  }

  async function cerca(job){
    barra('<b>Gestionale Paghera Auto</b> — cerco ' + esc(job.targa) + ' nell’anagrafica ProMEK…');
    var $t = $('#targa'), t0 = Date.now(), fermo = 0, $v = $();
    while(Date.now() - t0 < 8000 && !$t.data('ui-autocomplete')) await pausa(150);
    $t.val(job.targa).trigger('input');
    try { $t.autocomplete('search', job.targa); } catch(e){ barra('Campo targa non trovato in questa pagina: ProMEK potrebbe essere cambiato.', '#B82020'); return; }
    // manca davvero solo se ProMEK ha finito di rispondere da almeno 2 secondi e la targa non è tra le voci
    t0 = Date.now();
    while(Date.now() - t0 < 15000){
      await pausa(150);
      $v = $t.autocomplete('widget').find('li').filter(function(){ return pulito($(this).text()).indexOf(job.targa) === 0; }).first();
      if($v.length) break;
      if($.active > 0) fermo = 0; else if(!fermo) fermo = Date.now(); else if(Date.now() - fermo > 2000) break;
    }
    function vai(u){ window.onbeforeunload = null; $(window).off('beforeunload'); location.href = u; }   // il preventivo non viene salvato
    if(!$v.length){
      if(!fermo){ barra('ProMEK non ha risposto alla ricerca di ' + esc(job.targa) + '. Ricarica la pagina per riprovare.', '#B82020'); return; }
      vai('/anagrafiche/nuovo-veicolo'); return;
    }
    var $c = $v.find('a,div').first(); if(!$c.length) $c = $v;
    $c.trigger('mouseenter').trigger('click');
    t0 = Date.now(); var id = '';
    while(Date.now() - t0 < 8000 && !/^\d+$/.test(id)){ await pausa(150); id = ($('[name="head[veicoli_id]"]').first().val() || '') + ''; if(id === '0') id = ''; }
    if(!id){ barra('ProMEK conosce ' + esc(job.targa) + ' ma non ha aperto il veicolo. Ricarica la pagina per riprovare.', '#B82020'); return; }
    vai('/anagrafiche/nuovo-veicolo/' + id);
  }

  async function esistente(job){
    barra('<b>Gestionale Paghera Auto</b> — leggo i dati di ' + esc(job.targa) + '…');
    var t0 = Date.now();
    while(Date.now() - t0 < 9000 && !(pulito(valore('targa')) && scelta('gcat_versione_id'))) await pausa(250);
    var d = leggi();
    if(d.targa !== job.targa){ barra('Il veicolo aperto non è ' + esc(job.targa) + ': non riporto nulla.', '#B82020'); return; }
    d.gia_presente = true;
    barra('<b>' + esc(d.targa) + '</b> era già in ProMEK: dati riportati nel gestionale.', '#1F7A35');
    manda('VEI_FINE', d);
  }

  // Cliente: vale solo una corrispondenza certa (codice fiscale o partita IVA; altrimenti un solo nome identico)
  async function scegliCliente(c){
    var $n = $('#form [name=nominativo]').first(), testo = c.ragione_sociale || c.cognome || c.nome || '';
    if(!testo || !$n.length) return false;
    $n.val(testo).trigger('input'); try { $n.autocomplete('search', testo); } catch(e){ return false; }
    var voci = $(), t0 = Date.now();
    while(Date.now() - t0 < 6000){ await pausa(250); try { voci = $n.autocomplete('widget').find('li'); } catch(e){} if(voci.length && $.active === 0) break; }
    var cf = pulito(c.cf), pi = pulito(c.piva), nome = function(x){ return String(x || '').toUpperCase().split(/\s+/).filter(Boolean).sort().join(' '); };
    var atteso = nome(c.ragione_sociale || (c.cognome + ' ' + c.nome)), certi = [], uguali = [];
    voci.each(function(){
      var it = $(this).data('ui-autocomplete-item') || $(this).data('uiAutocompleteItem') || {}, k = it.cliente || {};
      var kcf = pulito(k.codice_fiscale), kpi = pulito(k.partita_iva);
      if((cf && kcf && cf === kcf) || (pi && kpi && pi === kpi)) certi.push(this);
      else if(nome(k.ragione_sociale || ((k.cognome || '') + ' ' + (k.nome || ''))) === atteso && !(cf && kcf) && !(pi && kpi)) uguali.push(this);
    });
    var li = certi.length === 1 ? certi[0] : (!certi.length && uguali.length === 1 ? uguali[0] : null);
    if(!li){ try { $n.autocomplete('close'); } catch(e){} $n.val(''); return false; }
    var $c = $(li).find('a,div').first(); if(!$c.length) $c = $(li);
    $c.trigger('mouseenter').trigger('click'); await pausa(600);
    return !!valore('anagrafiche_id');
  }

  async function nuovo(job){
    await pausa(800);
    var ok = await scegliCliente(job.cliente || {});
    $(campo('targa')).val(job.targa).trigger('input').trigger('change');
    var nomeC = (job.cliente && (job.cliente.ragione_sociale || [job.cliente.cognome, job.cliente.nome].filter(Boolean).join(' '))) || '';
    function istruzioni(){
      barra('<b>' + esc(job.targa) + ' non è in ProMEK.</b> ' + (ok ? 'Cliente: <b>' + esc(valore('nominativo')) + '</b>.' : '⚠️ Scegli tu il cliente' + (nomeC ? ' (in scheda: ' + esc(nomeC) + ')' : '') + '.') +
        ' Premi «Ricerca targa (costo 15 punti)», controlla e premi «Salva»: i dati tornano da soli nella scheda.', ok ? '#1A1A1A' : '#B86B00');
    }
    istruzioni();
    $(document).on('click', '#salvaform', function(){
      var d = leggi();
      if(d.targa !== job.targa){ barra('La targa è diversa da quella della scheda (' + esc(job.targa) + '): i dati non verranno riportati.', '#B82020'); manda('VEI_ANNULLA'); return; }
      manda('VEI_ATTESA', d);          // tenuti da parte: valgono solo se dopo il salvataggio ProMEK lascia questa pagina
      setTimeout(function(){
        barra('Se ProMEK ha confermato il salvataggio ma la pagina è rimasta qui: <button type="button" id="pmk-vei-ok" style="margin-left:8px;padding:6px 12px;border:0;border-radius:6px;font-weight:700;cursor:pointer">Riporta i dati nella scheda</button>');
        document.getElementById('pmk-vei-ok').onclick = function(){ manda('VEI_FINE', leggi()); barra('Dati riportati nel gestionale.', '#1F7A35'); };
      }, 6000);
    });
    $(document).on('click', '#annulla-inserimento', function(){ manda('VEI_ANNULLA'); });
  }

  window.addEventListener('message', function(ev){
    if(ev.source !== window || !ev.data || ev.data.source !== 'pmk-ext' || ev.data.type !== 'VEI_CERCA' || !ev.data.job || !$) return;
    var job = ev.data.job, p = location.pathname.replace(/\/$/, '');
    var fai = p === '/documenti-lavoro/nuovo-preventivo' ? cerca : /^\/anagrafiche\/nuovo-veicolo\/\d+$/.test(p) ? esistente : p === '/anagrafiche/nuovo-veicolo' ? nuovo : null;
    if(fai) fai(job).catch(function(e){ barra('Lettura interrotta: ' + esc(e && e.message || e) + '. Niente è stato salvato.', '#B82020'); });
  });
})();
