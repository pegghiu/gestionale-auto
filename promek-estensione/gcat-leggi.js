// Gira su GCAT. Fa qualcosa SOLO nella scheda aperta dall'estensione, per gli intervalli di servizio o per una ricerca di pastiglie e filtri:
// apre "Freni" e/o "Filtri", e per ogni codice originale legge dai Comparativi i codici Brembo e quelli delle altre marche. Non aggiunge nulla alla lista ricambi.
(function(){
  function aspetta(ms){ return new Promise(function(ok){ setTimeout(ok, ms); }); }
  async function finche(f, ms){ var t = Date.now(); for(;;){ var v = null; try { v = f(); } catch(e){} if(v) return v; if(Date.now() - t > ms) return null; await aspetta(250); } }
  function visibile(e){ return !!e && e.offsetParent !== null; }
  function pulito(s){ return String(s || '').replace(/\s+/g, ' ').trim(); }
  function norm(s){ return String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); }
  function fine(esito){ try { chrome.runtime.sendMessage({ type:'GCAT_FINE', esito: esito }); } catch(e){} }

  // Intervalli di servizio (HaynesPro) del veicolo: tutti i criteri proposti, con il motore già scelto da GCAT.
  // Se GCAT non ne ha scelto uno si leggono tutti i motori. Gli id della pagina sono doppi (c'è anche "Tagliandi"): si cerca solo nel riquadro giusto.
  async function intervalli(){
    // in ProMEK il veicolo è senza modello: GCAT apre la pagina iniziale invece del veicolo
    if(!/carpark/.test(location.pathname)) return { ok:false, definitivo:true, errore:'in ProMEK manca il modello del veicolo' };
    if(!await finche(function(){ return document.querySelector('#intervalli-servizio-tab'); }, 25000)) throw new Error('GCAT non si è aperto');
    var m = await finche(function(){ return (document.body.innerText || '').match(/Veicolo ricercato:\s*([^\n]+)/); }, 15000);
    if(!m) throw new Error('veicolo non riconosciuto da GCAT');
    document.querySelector('#intervalli-servizio-tab').click();
    var box = document.querySelector('#intervalli-servizio');
    function criteri(){ return [].slice.call(box.querySelectorAll('.div-criterio li')); }
    function motori(){ return [].slice.call(box.querySelectorAll('.div-veicolo-haynes li')); }
    function motoreScelto(){ return pulito((box.querySelector('.div-veicolo-haynes input') || {}).value); }
    function righe(){ return box.querySelectorAll('tr .nome, tr .testo').length; }
    function voci(){
      var out = [], v = null;
      [].forEach.call(box.querySelectorAll('tr .nome, tr .testo'), function(e){
        var t = pulito(e.textContent); if(!t) return;
        if(e.classList.contains('nome')){ v = { nome:t, testo:'' }; out.push(v); }
        else if(v) v.testo += (v.testo ? ' · ' : '') + t;
      });
      return out.filter(function(x){ return x.testo; });
    }
    var versioni = [];
    async function leggiCriteri(motore, attesa){
      await finche(function(){ return criteri().length; }, attesa);
      await aspetta(300);
      var n = criteri().length;
      for(var i = 0; i < n; i++){
        var li = criteri()[i]; if(!li) break;
        var nome = pulito(li.textContent);
        li.click();                                                        // la tabella si svuota subito e si riempie quando arrivano i dati
        if(!await finche(righe, 10000)) continue;
        await aspetta(300);
        versioni.push({ criterio: (motore ? motore + ' — ' : '') + nome, voci: voci() });
      }
    }
    await finche(function(){ return criteri().length || motori().length; }, 12000);
    if(motoreScelto() || motori().length < 2) await leggiCriteri('', 10000);
    else for(var k = 0; k < motori().length && k < 6; k++){ var mo = motori()[k], nm = pulito(mo.textContent); mo.click(); await leggiCriteri(nm, 6000); }
    if(!versioni.length) return { ok:false, definitivo:true, errore:'GCAT non ha intervalli di servizio per questo veicolo' };
    return { ok:true, veicolo: pulito(m[1]), versioni: versioni };
  }

  async function lavora(job){
    if(job.tipo === 'intervalli') return intervalli();
    if(!await finche(function(){ return document.querySelector('button.btn-freni'); }, 25000)) throw new Error('GCAT non si è aperto');
    var m = await finche(function(){ return (document.body.innerText || '').match(/Veicolo ricercato:\s*([^\n]+)/); }, 15000);
    if(!m) throw new Error('veicolo non riconosciuto da GCAT');
    var veicolo = pulito(m[1]);
    var modale = document.querySelector('#comparativi');
    if(!modale) throw new Error('finestra Comparativi non trovata');
    var posizioni = {}, saltate = {};
    (job.posizioni || []).forEach(function(p){ posizioni[p] = []; });
    // pastiglie dal tasto "Freni", filtri dal tasto "Filtri": si apre solo quello che serve
    function posFreni(t){ return !/pastiglie/i.test(t) ? null : /\bant/i.test(t) ? 'ant' : /\bpost/i.test(t) ? 'post' : null; }
    function posFiltri(t){
      if(/cambio|idroguida|condiz/i.test(t)) return null;
      return /^filtro olio\b/i.test(t) ? 'olio' : /^filtro aria\b/i.test(t) ? 'aria' : /^filtro (antipolline|abitacolo)/i.test(t) ? 'abit' : /^filtro (carburante|gasolio|nafta|benzina)/i.test(t) ? 'gasolio' : null;
    }
    if('ant' in posizioni || 'post' in posizioni) await leggiGruppo('button.btn-freni', /freni/i, posFreni, 'i ricambi dei freni');
    if(['olio', 'aria', 'abit', 'gasolio'].some(function(p){ return p in posizioni; })) await leggiGruppo('button.btn-filtri', /filtro/i, posFiltri, 'i filtri');
    var errori = Object.keys(saltate).map(function(p){ delete posizioni[p]; return saltate[p]; });
    return { ok:true, filtri:true, veicolo: veicolo, posizioni: posizioni, errore: errori.join('; ') || undefined };

    function modaleChiusa(){ return !modale.classList.contains('show') && getComputedStyle(modale).display === 'none'; }
    async function chiudiModale(){
      for(var n = 0; n < 4 && !modaleChiusa(); n++){
        var x = modale.querySelector('button.close');
        if(x && modale.classList.contains('show')) x.click();
        await finche(modaleChiusa, 2500);
      }
      await aspetta(150);
    }

    async function leggiGruppo(tasto, segno, posDi, cosa){
    // 1.7.3 (2/1/2027): premuto prima che GCAT abbia finito di caricare il veicolo, il tasto non fa niente. Si aspetta che sia visibile e, se l'elenco non arriva, si ripreme.
    await finche(function(){ var b = document.querySelector(tasto); return visibile(b) && !b.disabled; }, 15000);
    await aspetta(1500);
    var pronta = null;
    for(var giro = 0; giro < 4 && !pronta; giro++){
      document.querySelector(tasto).click();
      pronta = await finche(function(){ var tb = document.querySelector('.tabella-ricambi'); return tb && segno.test(tb.innerText) && [].some.call(tb.querySelectorAll('.ricambio'), visibile); }, 7000);
    }
    if(!pronta) throw new Error('GCAT non ha mostrato ' + cosa);
    await aspetta(1200);
    var figli = [].slice.call(document.querySelector('.tabella-ricambi').children);
    for(var i = 0; i < figli.length; i++){
      var t = pulito(figli[i].innerText);
      if(figli[i].classList.contains('container-codici')) continue;
      var pos = posDi(t);
      if(!pos || !(pos in posizioni) || saltate[pos]) continue;
      var box = figli[i].nextElementSibling;
      if(!box || !box.classList.contains('container-codici')) continue;
      var voci = [].filter.call(box.querySelectorAll('.ricambio'), visibile);
      for(var k = 0; k < voci.length; k++){
        var v = voci[k];
        var oe = pulito((v.querySelector('.codice') || {}).innerText);
        var bottone = v.querySelector('button.btn-show-comparativi');
        if(!oe) continue;
        var variante = { oe: oe, nota: pulito((v.querySelector('.ulteriore-descrizione-text') || {}).innerText), listino: pulito((v.querySelector('.prezzo-listino') || {}).innerText), brembo: [], altri: [] };
        if(pos === 'gasolio' && /\bcompl/i.test(t)) variante.compl = true;      // corpo filtro completo: alternativa al solo filtro
        if(!visibile(bottone)){ posizioni[pos].push(variante); continue; }      // tasto Comparativi nascosto: GCAT non ne ha per questo codice
        // 1.7.4 (2/1/2027): se la finestra di prima si sta ancora chiudendo GCAT ignora il clic. Si aspetta la chiusura completa e, se non si apre, si riprova.
        var aperta = null;
        for(var prova = 0; prova < 3 && !aperta; prova++){
          await chiudiModale();
          bottone.click();
          aperta = await finche(function(){
            if(!modale.classList.contains('show')) return false;
            var c = (modale.innerText || '').match(/Codice:\s*([^\n]+)/);
            return c && norm(oe).slice(-norm(c[1]).length) === norm(c[1]) && norm(c[1]).length > 3;
          }, 6000);
        }
        if(!aperta){ saltate[pos] = 'Comparativi di ' + oe + ' non caricati'; break; }      // solo questa posizione risulta non controllata, le altre valgono
        await finche(function(){ return modale.querySelectorAll('#table-rows tr').length > 0; }, 4000);   // se restano zero righe: nessun comparativo
        await aspetta(300);
        [].forEach.call(modale.querySelectorAll('#table-rows tr'), function(tr){
          var c = tr.children; if(c.length < 6) return;
          if(!/BREMBO/i.test(c[0].innerText)){     // tutte le altre marche: il gestionale le confronta con quelle presenti in magazzino
            variante.altri.push({ marca: pulito(c[0].innerText), codice: pulito(String(c[1].innerText || '').split('\n')[0]) });
            return;
          }
          variante.brembo.push({ codice: pulito(String(c[1].innerText || '').split('\n')[0]), descr: pulito(c[2].innerText), listino: pulito(c[5].innerText) });
        });
        posizioni[pos].push(variante);
        await chiudiModale();
      }
    }
    }
  }

  try {
    chrome.runtime.sendMessage({ type:'GCAT_JOB' }, function(job){
      if(chrome.runtime.lastError || !job) return;      // GCAT aperto a mano: non fare nulla
      lavora(job).then(fine, function(e){ fine({ ok:false, errore: String(e && e.message || e) }); });
    });
  } catch(e){}
})();
