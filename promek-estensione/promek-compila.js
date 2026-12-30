// Compila il modulo di ProMEK con i dati della scheda. NON salva: l'ultimo passo resta a chi guarda.
(function(){
  if(window.__pmkCompila) return; window.__pmkCompila = true;
  var $ = window.jQuery;
  function pausa(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }
  async function quieto(max){                       // aspetta che ProMEK finisca le sue richieste
    var t0 = Date.now(); await pausa(150);
    while($.active > 0 && Date.now() - t0 < (max || 8000)) await pausa(100);
    await pausa(120);
  }
  function num(n, dec){ return (Math.round((Number(n)||0) * Math.pow(10, dec||2)) / Math.pow(10, dec||2)).toFixed(dec||2); }
  function euro(n){ return '€ ' + (Number(n)||0).toLocaleString('it-IT', {minimumFractionDigits:2, maximumFractionDigits:2}); }
  function leggiTotale(sel){
    var t = ($(sel || '#totale_documento').text() || '').replace(/[^\d.,-]/g, '');
    if(/,\d{1,2}$/.test(t)) t = t.replace(/\./g, '').replace(',', '.');
    return parseFloat(t) || 0;
  }
  function righe(){ return $('#table-doc tbody tr').filter(function(){ return $(this).find('.elimina').length > 0; }).length; }
  function chiudiAvvisi(){
    var testo = '';
    $('#dialog-alert:visible, #modal-alert:visible').each(function(){
      testo += ' ' + $(this).find('.modal-body').text().replace(/\s+/g, ' ').trim();
      $(this).find('button').first().trigger('click');
    });
    return testo.trim();
  }
  function fuori(nome){ return $('[name="' + nome + '"]').filter(function(){ return !$(this).closest('.modal').length; }).first(); }
  function metti($el, v){ $el.val(v).trigger('input').trigger('keyup').trigger('change').trigger('blur'); }
  function scegliIva($sel, pct){
    if(pct == null || Number(pct) === 22) return true;
    var trovata = null;
    $sel.find('option').each(function(){ if($(this).text().trim() === Number(pct) + '%') trovata = this.value; });
    if(trovata == null) return false;
    $sel.val(trovata).trigger('change'); return true;
  }

  var $barra;
  function barra(html, colore){
    if(!$barra){
      $barra = $('<div id="pmk-barra"></div>').css({ position:'fixed', left:0, right:0, bottom:0, zIndex:99999, padding:'12px 18px',
        color:'#FFF', fontSize:'15px', lineHeight:1.45, boxShadow:'0 -4px 18px rgba(0,0,0,.3)', fontFamily:'Arial, sans-serif' }).appendTo(document.body);
    }
    $barra.css('background', colore || '#1A1A1A').html(html);
  }
  function esc(s){ return String(s == null ? '' : s).replace(/[&<>"]/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]; }); }

  async function compila(job){
    var avvisi = [], intestatoA = '';
    var nome = job.tipo === 'fattura' ? 'Fattura' : (job.dnf_tipo === 'sf' ? 'Documento non fiscale (segue fattura)' : 'Documento non fiscale (scontrino)');
    var nol = job.origine === 'noleggio';
    var rif = (nol ? 'dal noleggio ' : 'dalla scheda ') + esc(job.numero);
    barra('<b>Gestionale Paghera Auto</b> — compilo ' + nome + ' ' + rif + '… non toccare la pagina.');
    try {
      // 0. Noleggio (dal Planning Flotta Noleggio): numerazione -N e cliente scelto per nome, non dalla targa
      if(nol){
        var $ser = $('select[name="head[numerazione_multipla_id]"]'), vs = null;
        $ser.find('option').each(function(){ if($(this).text().trim() === (job.serie || '-N')) vs = this.value; });
        if(vs != null){ $ser.val(vs).trigger('change'); await quieto(5000); }
        else avvisi.push('Numerazione ' + (job.serie || '-N') + ' non trovata: sceglila a mano prima di salvare.');
        var cn = String(job.cliente_nome || '').toUpperCase().replace(/\s+/g, ' ').trim(), preso = false, $li = $();
        if(cn.length >= 3){
          var $n = fuori('head[nominativo]');
          $n.val(cn).trigger('input');
          try { $n.autocomplete('search', cn); } catch(e){}
          for(var q = 0; q < 40; q++){
            await pausa(150);
            try { $li = $n.autocomplete('widget').find('li'); } catch(e){ $li = $(); }
            if($li.length || (q > 8 && $.active === 0)) break;
          }
          var $giuste = $li.filter(function(){ var t = $(this).text().toUpperCase().replace(/\s+/g, ' ').trim(); return t === cn || t.indexOf(cn + ' - ') === 0; });
          var $una = $giuste.length === 1 ? $giuste : ($li.length === 1 ? $li : $());
          if($una.length){
            var $c = $una.find('a,div').first(); if(!$c.length) $c = $una;
            $c.trigger('mouseenter').trigger('click');
            await quieto(10000);
            preso = !!($('[name="head[anagrafiche_id]"]').val() || '');
          } else { try { $n.autocomplete('close'); } catch(e){} }
        }
        if(!preso) avvisi.push('Cliente ' + (cn || '(mancante)') + ' non scelto in automatico' + ($li.length > 1 ? ' (' + $li.length + ' nomi simili)' : $li.length ? '' : ' (non trovato in anagrafica)') + ': sceglilo a mano nel campo del nominativo.');
      }

      // 1. Veicolo e cliente dalla targa (anagrafica ProMEK, non consuma crediti)
      var targa = String(job.targa || '').toUpperCase().replace(/\s+/g, '');
      var agganciata = false;
      if(targa.length >= 4){
        var $t = $('#targa');
        $t.val(targa).trigger('input');
        try { $t.autocomplete('search', targa); } catch(e){}
        var $voce = $();
        for(var i = 0; i < 40 && !$voce.length; i++){
          await pausa(150);
          var $menu; try { $menu = $t.autocomplete('widget'); } catch(e){ $menu = $(); }
          $voce = $menu.find('li').filter(function(){ return $(this).text().toUpperCase().replace(/\s+/g, '').indexOf(targa) === 0; }).first();
          if(!$voce.length && i > 8 && $.active === 0 && $menu.find('li').length === 0) break;
        }
        if($voce.length){
          var $clic = $voce.find('a,div').first(); if(!$clic.length) $clic = $voce;
          $clic.trigger('mouseenter').trigger('click');
          await quieto(10000);
          agganciata = !!(fuori('head[nominativo]').val() || '').trim();
        } else {
          try { $t.autocomplete('close'); } catch(e){}
          $t.val('');
        }
      }
      if(!agganciata && !nol) avvisi.push('Targa ' + (targa || '(mancante)') + ' non trovata nell’anagrafica ProMEK: scegli cliente e veicolo a mano' + (job.cliente ? ' (in scheda: ' + job.cliente + ')' : '') + '.');
      if($('#modal-scelta-veicolo:visible').length) avvisi.push('Il cliente ha più veicoli: scegli quello giusto nella finestra aperta.');

      // 1b. Scheda da fatturare a un altro cliente (Gianluca, 30/12/2026): il veicolo resta del suo proprietario e si usa
      //     «Intesta documento ad altro nominativo» di ProMEK, con il cliente scelto per nome dall'anagrafica.
      if(job.fattura_a){
        var fa = String(job.fattura_a).toUpperCase().replace(/\s+/g, ' ').trim(), intestato = false, $fl = $();
        var $ck = fuori('head[intesta_a]'), $in = fuori('head[intesta_nominativo]');
        if($ck.length && $in.length && fa.length >= 3){
          if(!$ck.prop('checked')) $ck.trigger('click');
          await pausa(300);
          if(!$in.prop('disabled')){
            $in.val(fa).trigger('input');
            try { $in.autocomplete('search', fa); } catch(e){}
            for(var q2 = 0; q2 < 40; q2++){
              await pausa(150);
              try { $fl = $in.autocomplete('widget').find('li'); } catch(e){ $fl = $(); }
              if($fl.length || (q2 > 8 && $.active === 0)) break;
            }
            var $fg = $fl.filter(function(){ var t = $(this).text().toUpperCase().replace(/\s+/g, ' ').trim(); return t === fa || t.indexOf(fa + ' - ') === 0; });
            var $f1 = $fg.length === 1 ? $fg : ($fl.length === 1 ? $fl : $());
            if($f1.length){
              var $fc = $f1.find('a,div').first(); if(!$fc.length) $fc = $f1;
              $fc.trigger('mouseenter').trigger('click');
              await quieto(8000);
              intestato = !!(fuori('head[intesta_anagrafiche_id]').val() || '');
            } else { try { $in.autocomplete('close'); } catch(e){} }
          }
        }
        if(!intestato) avvisi.push('DA INTESTARE A ' + job.fattura_a + ': non scelto in automatico' + ($fl.length > 1 ? ' (' + $fl.length + ' nomi simili)' : ' (non trovato nell’anagrafica ProMEK)') + '. Spunta «Intesta documento ad altro nominativo» e sceglilo a mano prima di salvare.');
        else intestatoA = fuori('head[intesta_nominativo]').val() || job.fattura_a;
      }

      // 2. Km
      if(job.km) metti(fuori('head[km]'), String(job.km));

      // 2b. Documento non fiscale: ProMEK vuole la tipologia (scontrino / segue fattura) prima delle righe
      if(job.tipo === 'dnf'){
        var $tip = $('select[name="head[tipo_ricevuta]"]');
        if(job.dnf_tipo && $tip.find('option[value="' + job.dnf_tipo + '"]').length){ $tip.val(job.dnf_tipo).trigger('change'); await pausa(200); }
        else avvisi.push('Tipologia del documento non fiscale non impostata: sceglila e reinserisci le righe mancanti.');
      }

      // 3. Ricambi
      for(var r = 0; r < (job.ricambi || []).length; r++){
        var ri = job.ricambi[r], prima2 = righe();
        metti(fuori('codice'), ri.codice || '');
        await quieto(5000);
        metti(fuori('descrizione'), ri.descrizione || ri.codice || 'Ricambio');
        metti(fuori('prezzo_vendita'), num(ri.prezzo, 2));
        metti(fuori('quantita'), num(ri.qty, 2));
        metti(fuori('sconto1'), ri.sconto ? num(ri.sconto, 2) : '');
        if(!scegliIva(fuori('iva_id'), ri.iva)) avvisi.push('Aliquota IVA ' + ri.iva + '% non trovata per ' + (ri.codice || ri.descrizione) + ': controlla la riga.');
        await pausa(120);
        $('#inserisci-riga-button').trigger('click');
        for(var k3 = 0; k3 < 50 && righe() <= prima2; k3++) await pausa(100);
        await quieto(5000);
        var a2 = chiudiAvvisi();
        if(righe() <= prima2){ avvisi.push('Riga non inserita: ' + (ri.codice || '') + ' ' + (ri.descrizione || '') + (a2 ? ' (' + a2 + ')' : '') + '.'); $('#annulla-inserisci-riga-button').trigger('click'); }
      }

      // 4. Manodopera: sempre in fondo, dopo i ricambi (Gianluca, 29/12/2026)
      for(var m = 0; m < (job.manodopera || []).length; m++){
        var md = job.manodopera[m], prima = righe();
        $('#modal-manodopera-button').trigger('click');
        var $M = $('#modal-manodopera');
        for(var k = 0; k < 30 && !$M.is(':visible'); k++) await pausa(100);
        await pausa(250);
        metti($M.find('[name="quantita"]'), num(md.ore, 2));
        metti($M.find('[name="prezzo_vendita"]'), num(md.prezzo, 2));
        if(md.sconto) metti($M.find('[name="sconto1"]'), num(md.sconto, 2));
        metti($M.find('[name="descrizione"]'), md.descrizione || 'Manodopera');
        await pausa(150);
        $('#modal-manodopera-insert').trigger('click');
        for(var k2 = 0; k2 < 40 && righe() <= prima; k2++) await pausa(100);
        var a1 = chiudiAvvisi();
        if(righe() <= prima){ avvisi.push('Manodopera non inserita (' + num(md.ore) + ' h × ' + num(md.prezzo) + ')' + (a1 ? ': ' + a1 : '') + '.'); $M.find('#modal-manodopera-cancel').trigger('click'); }
        await pausa(350);
      }

      // 5. Nota interna (non va in stampa)
      var $nota = $('textarea[name="head[nota_non_in_stampa]"]');
      if($nota.length && !$nota.val()) metti($nota, (nol ? 'Noleggio ' : 'Scheda gestionale ') + job.numero);

      // 6. Arrotondamento della scheda, con la finestra di ProMEK (solo verso il basso)
      await quieto(4000);
      var arrotondato = false, pieno = leggiTotale();
      if(job.arrotonda && pieno - job.arrotonda > 0.004){
        $('#modal-arrotondamento-button').trigger('click');
        var $A = $('#modal-arrotondamento');
        for(var k4 = 0; k4 < 30 && !$A.is(':visible'); k4++) await pausa(100);
        await pausa(400);
        $('#importo-arrotondato').val(num(job.arrotonda, 2)).trigger('input').trigger('keyup').trigger('change');
        $('#modal-salva-arrotondamento').trigger('click');
        for(var k5 = 0; k5 < 30 && Math.abs(leggiTotale('#totale_arrotondato') - job.arrotonda) > 0.004; k5++) await pausa(100);
        await pausa(300);
        var a3 = chiudiAvvisi();
        arrotondato = Math.abs(leggiTotale('#totale_arrotondato') - job.arrotonda) <= 0.004;
        if(!arrotondato) avvisi.push('Arrotondamento a ' + euro(job.arrotonda) + ' non riuscito' + (a3 ? ' (' + a3 + ')' : '') + ': usa «Arrotonda il totale».');
      }

      // 7. Controllo del totale
      var tot = arrotondato ? leggiTotale('#totale_arrotondato') : leggiTotale(), atteso = Number(job.totale) || 0;
      var uguale = Math.abs(tot - atteso) <= 0.02;
      if(!uguale) avvisi.push('Totale diverso: ' + (nol ? 'planner ' : 'scheda ') + euro(atteso) + ', ProMEK ' + euro(tot) + '.');
      window.scrollTo(0, 0);
      barra('<b>' + nome + ': compilato ' + rif + '</b> — totale ' + euro(tot) +
        (uguale ? (nol ? ' (uguale al planner)' : ' (uguale alla scheda)') : '') + (arrotondato ? ', arrotondato da ' + euro(pieno) : '') + '. ' + (intestatoA ? 'Intestato a <b>' + esc(intestatoA) + '</b>. ' : '') + 'Non è salvata: controlla e premi «Salva e continua».' +
        (avvisi.length ? '<br>⚠️ ' + avvisi.map(esc).join('<br>⚠️ ') : '') +
        ' <a href="#" id="pmk-chiudi" style="color:#FFF;margin-left:10px;text-decoration:underline">nascondi</a>',
        avvisi.length ? '#B82020' : '#1F7A35');
      $('#pmk-chiudi').on('click', function(e){ e.preventDefault(); $barra.remove(); $barra = null; });
    } catch(e){
      barra('<b>Compilazione interrotta</b> alla scheda ' + esc(job.numero) + ': ' + esc(e && e.message || e) + '. Niente è stato salvato: completa a mano o chiudi la pagina.', '#B82020');
    }
  }

  window.addEventListener('message', function(ev){
    if(ev.source !== window || !ev.data || ev.data.source !== 'pmk-ext' || ev.data.type !== 'PMK_COMPILA' || !ev.data.job) return;
    if(!$ || !$('#inserisci-riga-button').length){ return; }
    compila(ev.data.job);
  });
})();
