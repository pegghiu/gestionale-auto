// Gira su GCAT. Fa qualcosa SOLO nella scheda aperta dall'estensione per una ricerca pastiglie:
// apre "Freni", e per ogni codice originale di pastiglie legge dai Comparativi i codici Brembo. Non aggiunge nulla alla lista ricambi.
(function(){
  function aspetta(ms){ return new Promise(function(ok){ setTimeout(ok, ms); }); }
  async function finche(f, ms){ var t = Date.now(); for(;;){ var v = null; try { v = f(); } catch(e){} if(v) return v; if(Date.now() - t > ms) return null; await aspetta(250); } }
  function visibile(e){ return !!e && e.offsetParent !== null; }
  function pulito(s){ return String(s || '').replace(/\s+/g, ' ').trim(); }
  function norm(s){ return String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); }
  function fine(esito){ try { chrome.runtime.sendMessage({ type:'GCAT_FINE', esito: esito }); } catch(e){} }

  async function lavora(job){
    if(!await finche(function(){ return document.querySelector('button.btn-freni'); }, 25000)) throw new Error('GCAT non si è aperto');
    var m = await finche(function(){ return (document.body.innerText || '').match(/Veicolo ricercato:\s*([^\n]+)/); }, 15000);
    if(!m) throw new Error('veicolo non riconosciuto da GCAT');
    var veicolo = pulito(m[1]);
    document.querySelector('button.btn-freni').click();
    var pronta = await finche(function(){ return [].some.call(document.querySelectorAll('.tabella-ricambi .ricambio'), visibile); }, 25000);
    if(!pronta) throw new Error('GCAT non ha mostrato i ricambi dei freni');
    await aspetta(1200);

    var modale = document.querySelector('#comparativi');
    if(!modale) throw new Error('finestra Comparativi non trovata');
    var posizioni = {};
    (job.posizioni || []).forEach(function(p){ posizioni[p] = []; });
    var figli = [].slice.call(document.querySelector('.tabella-ricambi').children);
    for(var i = 0; i < figli.length; i++){
      var t = pulito(figli[i].innerText);
      if(figli[i].classList.contains('container-codici') || !/pastiglie/i.test(t)) continue;
      var pos = /\bant/i.test(t) ? 'ant' : /\bpost/i.test(t) ? 'post' : null;
      if(!pos || !(pos in posizioni)) continue;
      var box = figli[i].nextElementSibling;
      if(!box || !box.classList.contains('container-codici')) continue;
      var voci = [].filter.call(box.querySelectorAll('.ricambio'), visibile);
      for(var k = 0; k < voci.length; k++){
        var v = voci[k];
        var oe = pulito((v.querySelector('.codice') || {}).innerText);
        var bottone = v.querySelector('button.btn-show-comparativi');
        if(!oe || !bottone) continue;
        var variante = { oe: oe, nota: pulito((v.querySelector('.ulteriore-descrizione-text') || {}).innerText), listino: pulito((v.querySelector('.prezzo-listino') || {}).innerText), brembo: [] };
        bottone.click();
        var aperta = await finche(function(){
          if(!modale.classList.contains('show')) return false;
          var c = (modale.innerText || '').match(/Codice:\s*([^\n]+)/);
          return c && norm(oe).slice(-norm(c[1]).length) === norm(c[1]) && norm(c[1]).length > 3;
        }, 12000);
        if(!aperta) throw new Error('Comparativi di ' + oe + ' non caricati');
        await finche(function(){ return modale.querySelectorAll('#table-rows tr').length > 0; }, 4000);   // se restano zero righe: nessun comparativo
        await aspetta(300);
        [].forEach.call(modale.querySelectorAll('#table-rows tr'), function(tr){
          var c = tr.children; if(c.length < 6) return;
          if(!/BREMBO/i.test(c[0].innerText)) return;
          variante.brembo.push({ codice: pulito(String(c[1].innerText || '').split('\n')[0]), descr: pulito(c[2].innerText), listino: pulito(c[5].innerText) });
        });
        posizioni[pos].push(variante);
        var x = modale.querySelector('button.close'); if(x) x.click();
        await finche(function(){ return !modale.classList.contains('show'); }, 4000);
        await aspetta(400);
      }
    }
    return { ok:true, veicolo: veicolo, posizioni: posizioni };
  }

  try {
    chrome.runtime.sendMessage({ type:'GCAT_JOB' }, function(job){
      if(chrome.runtime.lastError || !job) return;      // GCAT aperto a mano: non fare nulla
      lavora(job).then(fine, function(e){ fine({ ok:false, errore: String(e && e.message || e) }); });
    });
  } catch(e){}
})();
