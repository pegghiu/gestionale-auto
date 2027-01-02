/* ============================================================
   SCRIVI SU PROMEK — bottone condiviso (scheda.html, schede.html)
   Scelta immediata Fattura / Documento non fiscale: si apre ProMEK
   con il documento già compilato dalla scheda. Niente viene salvato
   né inviato: l'ultimo "Salva e continua" resta a chi guarda.
   Serve l'estensione Chrome della cartella promek-estensione.
   ============================================================ */
(function(){
  var TIPI = { fattura:'Fattura', dnf:'Documento non fiscale' };
  var r2 = function(n){ return Math.round((Number(n)||0) * 100) / 100; };

  function esc(s){ return String(s == null ? '' : s).replace(/[&<>"]/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]; }); }
  function euro(n){ return '€ ' + (Number(n)||0).toLocaleString('it-IT',{minimumFractionDigits:2,maximumFractionDigits:2}); }
  function avviso(msg, tipo){ if(typeof window.toast === 'function') window.toast(msg, tipo||''); }
  function collegato(){ return document.documentElement.hasAttribute('data-pmk-ext'); }
  function chiudi(){ var o = document.getElementById('pmkOverlay'); if(o) o.remove(); }

  // Manodopera sui documenti e sulle stampe (Gianluca, 29/12/2026): si chiama sempre "Manodopera"; quello che è scritto
  // nella descrizione della riga segue con "e ...". La nota della scheda ("problema") non ci finisce più.
  function descrManodopera(x){
    var t = String(x == null ? '' : x).replace(/\s+/g, ' ').trim().replace(/[\s,;.\-–—]+$/, '');
    t = t.replace(/^manodopera(\s+totale)?\s*([,;:+&\-–—]\s*|\s(?=ed?\s)|$)/i, '').replace(/^ed?\s+/i, '').trim();
    if(!t) return 'Manodopera';
    if(/^manodopera\b/i.test(t)) return t;                                   // "Manodopera per ...": va già bene
    if(t === t.toUpperCase() && /[A-Z]{5}/.test(t)) return 'MANODOPERA ' + (/^E/.test(t) ? 'ED ' : 'E ') + t;
    if(/^[A-ZÀ-Ý][a-zà-ÿ]/.test(t)) t = t.charAt(0).toLowerCase() + t.slice(1);
    return 'Manodopera ' + (/^[eè]/i.test(t) ? 'ed ' : 'e ') + t;
  }

  // Revisione (Gianluca, 29/12/2026): 110 € IVA compresa = voce da 80 € + 30 € di manodopera. Qui i prezzi sono senza IVA.
  var REVISIONE = { voce:65.57, manodopera:24.59 };
  function eRevisione(d){ return /^\s*revisione(\s+(auto|veicolo|autoveicolo|autocarro|furgone|periodica|ministeriale))?\s*$/i.test(String(d || '')); }

  // Riga con sconto: percentuale così com'è; sconto in euro riportato sul prezzo unitario
  function conSconto(qty, prezzo, sconto, tipo){
    var s = Number(sconto)||0;
    if(s <= 0) return { prezzo:r2(prezzo), sconto:0 };
    if(tipo === 'eur'){
      var netto = Math.max(0, qty * prezzo - s);
      return { prezzo: qty ? r2(netto / qty) : r2(prezzo), sconto:0 };
    }
    return { prezzo:r2(prezzo), sconto:Math.min(100, s) };
  }

  // Legge la scheda salvata e prepara le righe del documento (stesse regole del riepilogo della scheda)
  async function prepara(sb, schedaId, tipo, sub){
    var a = await sb.from('rapportini').select('*').eq('id', schedaId).single();
    if(a.error) throw a.error;
    var s = a.data;
    var b = await sb.from('rapportini_giornalieri').select('ore,elementi').eq('scheda_id', schedaId);
    if(b.error) throw b.error;
    var giorni = b.data || [];

    // ore per tariffa, dai rapportini
    var perTariffa = {}, oreTot = 0, euroTot = 0;
    giorni.forEach(function(g){
      (Array.isArray(g.ore) ? g.ore : []).forEach(function(o){
        var h = parseFloat(o.ore)||0, t = parseFloat(o.tariffa)||0;
        if(h <= 0) return;
        perTariffa[t] = (perTariffa[t]||0) + h; oreTot += h; euroTot += h * t;
      });
    });
    oreTot = r2(oreTot); euroTot = r2(euroTot);

    var rip = s.riepilogo_override;
    var haRip = rip && Array.isArray(rip.ricambi);
    // Pagamento diviso (Gianluca, 30/12/2026): nel documento vanno solo le righe del cliente e il totale è quello che paga lui.
    // quota_vendite e totale_cliente li calcola il database a ogni salvataggio (_riep_diviso).
    var diviso = !!(haRip && rip.diviso === true && Number(s.quota_vendite) > 0);
    var ricambi = [], revExtra = 0;
    if(haRip){
      // stesso ordine fisso della scheda (olio, filtro olio, antipolline, gasolio, aria, candele, dischi e pastiglie ant./post., resto)
      var rango = function(el){
        var d = ' ' + String(el.descrizione||'').toLowerCase() + ' ', ant = /\bant|anterior/.test(d), post = /\bpost|posterior/.test(d), f = /filtr/.test(d);
        if(f && /olio/.test(d)) return 2; if((f && /(polline|abitacolo|clima)/.test(d)) || /antipolline/.test(d)) return 3;
        if(f && /(gasolio|carburante|combustibile|nafta|benzina)/.test(d)) return 4; if(f && /aria/.test(d)) return 5; if(f) return 5.5;
        if(/candel/.test(d)) return 6; if(/disc/.test(d)) return post && !ant ? 9 : 7; if(/pastigli|pattin/.test(d)) return post && !ant ? 10 : 8;
        if(el.categoria === 'olio' || /\bolio\b/.test(d)) return 1;
        return 50 + Math.max(0, ['olio','filtri','dischi','pastiglie','liquidi','altro'].indexOf(el.categoria));
      };
      rip.ricambi.map(function(el, i){ return { el:el, i:i, r:rango(el) }; }).sort(function(a, b){ return a.r - b.r || a.i - b.i; }).map(function(x){ return x.el; }).forEach(function(el){
        var q = parseFloat(el.qty)||0; if(q <= 0) return;
        if(diviso && el.vendite === true) return;          // pagamento diviso: riga a carico di Vendite, non va nel documento del cliente
        var c = conSconto(q, parseFloat(el.prezzo)||0, el.sconto, el.sconto_tipo);
        ricambi.push({ codice:(el.codice||'').trim(), descrizione:(el.descrizione||'').trim(), qty:q, prezzo:c.prezzo, sconto:c.sconto, iva:el.iva_pct });
      });
    } else {
      var mappa = {};
      giorni.forEach(function(g){
        (Array.isArray(g.elementi) ? g.elementi : []).forEach(function(el){
          if(el.tipo !== 'ricambio' || el.reso_confermato === true) return;
          var q = parseFloat(el.qty)||0, p = parseFloat(el.prezzo)||0; if(q <= 0) return;
          var cod = (el.codice||'').trim(), des = (el.descrizione||'').trim();
          var k = cod ? cod + (/addebito|contribut|trasporto/i.test(des) ? '|spesa' : '') : ('desc:' + des.toLowerCase());
          // scheda mai aperta: la revisione segnata dai ragazzi vale il prezzo fisso, qualunque cosa abbiano scritto
          if(/^INT-/i.test(cod) && eRevisione(des)){ p = REVISIONE.voce; revExtra = r2(revExtra + REVISIONE.manodopera); }
          if(mappa[k]){ mappa[k].qty += q; if(p > mappa[k].prezzo) mappa[k].prezzo = p; }
          else mappa[k] = { codice:cod, descrizione:des, qty:q, prezzo:r2(p), sconto:0, iva:el.iva_pct };
        });
      });
      ricambi = Object.keys(mappa).map(function(k){ return mappa[k]; });
    }

    // manodopera
    var mdOre = haRip && rip.manodopera_ore != null ? r2(rip.manodopera_ore) : oreTot;
    var mdTot = haRip && rip.manodopera_totale != null ? r2(rip.manodopera_totale) : euroTot;
    var mdSc  = haRip ? (parseFloat(rip.manodopera_sconto)||0) : 0;
    var mdScTipo = haRip && rip.manodopera_sconto_tipo === 'eur' ? 'eur' : 'pct';
    var descr = descrManodopera(haRip ? rip.manodopera_descrizione : '').slice(0, 200);
    var manodopera = [];
    // ore arrivate a scheda chiusa sullo schermo: il database ha riscritto la manodopera senza quella della revisione
    if(haRip && !rip.manodopera_mano && Math.abs(mdTot - euroTot) < 0.015) revExtra = r2(rip.ricambi.filter(function(x){ return x.revisione === true; }).length * REVISIONE.manodopera);
    mdTot = r2(mdTot + revExtra);
    if(mdTot > 0){
      var scPct = 0;
      if(mdSc > 0 && mdScTipo === 'eur'){ mdTot = r2(Math.max(0, mdTot - mdSc)); }
      else if(mdSc > 0){ scPct = Math.min(100, mdSc); }
      var dettaglio = Math.abs(mdOre - oreTot) < 0.005 && Math.abs(mdTot - euroTot) < 0.015;
      if(dettaglio){
        Object.keys(perTariffa).forEach(function(t){ manodopera.push({ ore:r2(perTariffa[t]), prezzo:r2(t), sconto:scPct, descrizione:descr }); });
      } else {
        var orario = mdOre > 0 ? r2(mdTot / mdOre) : 0;
        if(mdOre > 0 && Math.abs(r2(orario * mdOre) - mdTot) < 0.005) manodopera.push({ ore:mdOre, prezzo:orario, sconto:scPct, descrizione:descr });
        else manodopera.push({ ore:1, prezzo:mdTot, sconto:scPct, descrizione:descr });
      }
    }

    // Sconto sul totale della scheda (riepilogo.sconto_totale): in ProMEK non c'è un campo unico,
    // quindi va riportato sulle righe. Percentuale: si somma allo sconto di ogni riga.
    // Euro o cifra finale: percentuale sui ricambi e il resto sulla manodopera, così l'imponibile torna al centesimo.
    // "Totale da pagare" più basso del totale: le righe restano intere e si usa "Arrotonda il totale" di ProMEK (Gianluca, 29/12/2026).
    var scTot = haRip ? (parseFloat(rip.sconto_totale)||0) : 0, arrotonda = null;
    if(diviso){
      if(rip.manodopera_vendite === true) manodopera = [];
      var nettoD = function(x, q){ return q * x.prezzo * (1 - (x.sconto||0) / 100); };
      var impCli = r2((Number(s.totale_cliente) || 0) / 1.22);
      var lordoCli = ricambi.reduce(function(a, x){ return a + nettoD(x, x.qty); }, 0) + manodopera.reduce(function(a, x){ return a + nettoD(x, x.ore); }, 0);
      var fD = lordoCli > 0 ? impCli / lordoCli : 1;
      var unisciD = function(x){ x.sconto = r2(100 * (1 - (1 - (x.sconto||0) / 100) * fD)); };
      if(impCli <= 0){ ricambi = []; manodopera = []; }
      else if(isFinite(fD) && Math.abs(fD - 1) > 0.00001){
        // stessa regola dello sconto in euro: percentuale sui ricambi e il resto sulla manodopera, così l'imponibile torna al centesimo
        if(fD < 1) ricambi.forEach(unisciD);
        var ricDopoD = ricambi.reduce(function(a, x){ return a + r2(nettoD(x, x.qty)); }, 0), restoD = r2(impCli - ricDopoD);
        if(manodopera.length && restoD > 0) manodopera = [{ ore:1, prezzo:restoD, sconto:0, descrizione:descr }];
        else if(fD < 1) manodopera.forEach(unisciD);
      }
    } else if(scTot > 0){
      var nettoRiga = function(x, q){ return q * x.prezzo * (1 - (x.sconto||0) / 100); };
      var ricNetto = ricambi.reduce(function(a, x){ return a + nettoRiga(x, x.qty); }, 0);
      var mdNetto = manodopera.reduce(function(a, x){ return a + nettoRiga(x, x.ore); }, 0);
      var lordo = ricNetto + mdNetto, f = 1;
      if(rip.sconto_totale_tipo === 'eur') f = Math.max(0, lordo * 1.22 - scTot) / (lordo * 1.22);
      else if(rip.sconto_totale_tipo === 'finale') f = scTot / (lordo * 1.22);
      else f = 1 - Math.min(100, scTot) / 100;
      var unisci = function(x){ x.sconto = r2(100 * (1 - (1 - (x.sconto||0) / 100) * f)); };
      if(rip.sconto_totale_tipo === 'finale' && lordo > 0 && f < 1 && r2(lordo * 1.22) - r2(scTot) > 0.004) arrotonda = r2(scTot);
      else if(lordo > 0 && isFinite(f) && Math.abs(f - 1) > 0.00001){
        var esatto = rip.sconto_totale_tipo === 'eur' || rip.sconto_totale_tipo === 'finale';
        if(!esatto){ ricambi.forEach(unisci); manodopera.forEach(unisci); }
        else {
          if(f < 1) ricambi.forEach(unisci);
          var ricDopo = ricambi.reduce(function(a, x){ return a + r2(nettoRiga(x, x.qty)); }, 0);
          var resto = r2(r2(lordo * f) - ricDopo);
          if(manodopera.length && resto > 0){
            manodopera = [{ ore:1, prezzo:resto, sconto:0, descrizione:descr }];
          } else if(f < 1){ manodopera.forEach(unisci); }
        }
      }
    }

    return {
      tipo:tipo, dnf_tipo:(tipo === 'dnf' ? (sub || '-') : null), scheda_id:s.id, numero:s.numero || '', targa:s.targa || '', km:s.km || '', cliente:s.cliente_nome || '', fattura_a:String(s.fattura_a_nome || '').trim(),
      arrotonda:arrotonda, totale:diviso ? r2(s.totale_cliente) : r2(s.totale), diviso:diviso, quota_vendite:diviso ? r2(s.quota_vendite) : 0, lavoro:String(s.problema || '').replace(/\s*—\s*(LAVORO CONCLUSO|DA CONCLUDERE:.*)$/, '').trim(), manodopera:manodopera, ricambi:ricambi
    };
  }

  // Passa la scheda all'estensione, che apre ProMEK nella scheda accanto
  function invia(job){
    return new Promise(function(ok){
      var id = 'pmk' + Date.now(), finito = false;
      function ascolta(ev){
        if(ev.source !== window || !ev.data || ev.data.source !== 'pmk-ext' || ev.data.type !== 'PMK_ESITO' || ev.data.id !== id) return;
        finito = true; window.removeEventListener('message', ascolta); ok(ev.data);
      }
      window.addEventListener('message', ascolta);
      window.postMessage({ source:'pmk-gestionale', type:'PMK_SCRIVI', id:id, job:job }, location.origin);
      setTimeout(function(){ if(!finito){ window.removeEventListener('message', ascolta); ok({ ok:false, ricarica:true }); } }, 4000);
    });
  }

  // Finestra di scelta. scheda = {id, numero, targa, cliente, totale, avviso}
  function apri(sb, scheda){
    _sbUltimo = sb || _sbUltimo;
    chiudi();
    var o = document.createElement('div');
    o.id = 'pmkOverlay';
    o.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:900;display:flex;align-items:center;justify-content:center;font-family:inherit';
    var corpo;
    if(collegato()){
      corpo =
        // Scontrino diretto dalla cassa (31/12/2026): c'è solo da «Chiudi & Fattura» e solo se scontrino.js è acceso
        (typeof scheda.scontrino === 'function' ? '<button type="button" id="pmkScontrino" style="padding:14px 16px;border:2px solid #1F7A35;background:#1F7A35;color:#FFF;border-radius:8px;font-size:16px;font-weight:700;cursor:pointer">🧾 Scontrino<br><span style="font-size:12px;font-weight:600">esce subito dalla cassa, senza ProMEK</span></button>' : '') +
        '<div style="font-size:13px;font-weight:600">Che documento vuoi in ProMEK?</div>' +
        '<div style="display:flex;gap:10px;flex-wrap:wrap">' +
        '<button type="button" data-tipo="dnf" data-sub="-" class="pmkBtn" style="flex:1 1 200px;padding:14px 12px;border:2px solid #1A1A1A;background:#FFF;color:#1A1A1A;border-radius:8px;font-size:15px;font-weight:700;cursor:pointer">Documento non fiscale<br><span style="font-size:12px;font-weight:600;color:#706C65">con scontrino</span></button>' +
        '<button type="button" data-tipo="dnf" data-sub="sf" class="pmkBtn" style="flex:1 1 200px;padding:14px 12px;border:2px solid #1A1A1A;background:#FFF;color:#1A1A1A;border-radius:8px;font-size:15px;font-weight:700;cursor:pointer">Documento non fiscale<br><span style="font-size:12px;font-weight:600;color:#706C65">segue fattura</span></button>' +
        '</div>' +
        '<button type="button" data-tipo="fattura" class="pmkBtn" style="padding:14px 16px;border:2px solid #E85A00;background:#E85A00;color:#FFF;border-radius:8px;font-size:16px;font-weight:700;cursor:pointer">Fattura</button>' +
        '<div id="pmkMsg" style="font-size:13px;color:#706C65;line-height:1.45">ProMEK si apre nella scheda accanto con il documento già compilato. Non viene salvato: lo controlli e premi tu «Salva e continua».</div>';
    } else {
      corpo =
        '<div style="background:#F4F2EE;border:1px solid #DDD9D2;border-radius:8px;padding:14px 16px;font-size:14px;line-height:1.55">' +
        '<b>Su questo computer il collegamento con ProMEK non è ancora installato.</b><br>' +
        'Si fa una volta sola, in Chrome:<br>' +
        '1. apri <span style="font-family:monospace">chrome://extensions</span><br>' +
        '2. accendi «Modalità sviluppatore» (in alto a destra)<br>' +
        '3. premi «Carica estensione non pacchettizzata» e scegli la cartella <span style="font-family:monospace">C:\\gestionale-auto\\promek-estensione</span><br>' +
        '4. ricarica questa pagina.</div>';
    }
    // Fattura officina dal gestionale (Gianluca, 02/01/2027): su ProMEK non si fa più, così non nasce doppia
    if(scheda.officina && collegato()) corpo = corpo.replace(/<button type="button" data-tipo="fattura"[^>]*>Fattura<\/button>/, '');
    if(typeof scheda.fattura === 'function') corpo = '<button type="button" id="pmkFatt" style="padding:14px 16px;border:2px solid #E85A00;background:#E85A00;color:#FFF;border-radius:8px;font-size:16px;font-weight:700;cursor:pointer">Fattura elettronica<br><span style="font-size:12px;font-weight:600">dal gestionale, senza ProMEK</span></button>' + corpo;
    else if(scheda.officina) corpo += '<div style="font-size:13px;color:#706C65">La fattura si fa da «Chiudi & Fattura»: non passa più da ProMEK.</div>';
    o.innerHTML =
      '<div style="background:#FFF;border-radius:10px;width:min(520px,calc(100vw - 32px));max-height:88vh;overflow:auto;box-shadow:0 20px 60px rgba(0,0,0,.3)">' +
        '<div style="padding:16px 20px;border-bottom:1px solid #DDD9D2;display:flex;justify-content:space-between;align-items:center">' +
          '<span style="font-size:17px;font-weight:700">' + (typeof scheda.fattura === 'function' ? 'Che documento fai?' : 'Scrivi su ProMEK') + '</span>' +
          '<button type="button" id="pmkX" style="background:none;border:none;font-size:22px;cursor:pointer;color:#706C65;line-height:1">×</button>' +
        '</div>' +
        '<div style="padding:18px 20px;display:flex;flex-direction:column;gap:12px">' +
          '<div style="font-size:14px"><b style="font-family:monospace;font-size:15px">' + esc(scheda.numero||'') + '</b>' +
            (scheda.targa ? ' · ' + esc(scheda.targa) : '') + (scheda.cliente ? ' · ' + esc(scheda.cliente) : '') +
            '<div style="margin-top:4px;font-weight:700">Totale scheda ' + euro(scheda.totale) + '</div>' +
            (scheda.cliente_paga != null ? '<div style="margin-top:4px;background:#FFF3C4;border:1px solid #E0B400;border-radius:6px;padding:6px 10px;font-size:13px">Pagamento diviso: nel documento va solo la parte del cliente, <b>' + euro(scheda.cliente_paga) + '</b>. Il resto è a carico di Vendite.</div>' : '') + '</div>' +
          (scheda.fatturaA ? '<div style="background:#FFF3C4;border:1px solid #E0B400;border-radius:6px;padding:10px 12px;font-size:14px">Da fatturare a: <b>' + esc(scheda.fatturaA) + '</b><br><span style="font-size:12px">ProMEK lo mette in «Intesta documento ad altro nominativo»: controlla che sia quello giusto prima di salvare.</span></div>' : '') +
          (scheda.avviso ? '<div style="background:#FFF4E5;border:1px solid #F0C27A;border-radius:6px;padding:10px 12px;font-size:13px">' + esc(scheda.avviso) + '</div>' : '') +
          corpo +
        '</div>' +
      '</div>';
    document.body.appendChild(o);
    o.addEventListener('click', function(ev){ if(ev.target === o) chiudi(); });
    document.getElementById('pmkX').onclick = chiudi;
    var bSco = document.getElementById('pmkScontrino');
    if(bSco) bSco.onclick = function(){ chiudi(); scheda.scontrino(); };

    var bFat = document.getElementById('pmkFatt');
    if(bFat) bFat.onclick = function(){ chiudi(); scheda.fattura(); };

    var bottoni = o.querySelectorAll('.pmkBtn');
    function blocca(si){ Array.prototype.forEach.call(bottoni, function(x){ x.disabled = si; x.style.opacity = si ? '.55' : '1'; }); }
    function scrivi(testo, colore){ var m = document.getElementById('pmkMsg'); if(m){ m.textContent = testo; m.style.color = colore || '#706C65'; } }
    Array.prototype.forEach.call(bottoni, function(b){
      b.onclick = async function(){
        var tipo = b.getAttribute('data-tipo');
        blocca(true); scrivi('Preparo ' + TIPI[tipo] + '…');
        try {
          // dalla pagina della scheda: prima salva e mette il suffisso del documento scelto
          if(typeof scheda.prima === 'function'){ scrivi('Salvo la scheda…'); await scheda.prima(tipo, b.getAttribute('data-sub')); scrivi('Preparo ' + TIPI[tipo] + '…'); }
          var job = await prepara(sb, scheda.id, tipo, b.getAttribute('data-sub'));
          if(!job.manodopera.length && !job.ricambi.length){ scrivi('La scheda non ha né ore né ricambi: non c’è niente da scrivere.', '#B82020'); blocca(false); return; }
          var esito = await invia(job);
          if(esito.ok){ chiudi(); avviso('ProMEK aperto: ' + TIPI[tipo] + ' della scheda ' + (job.numero||''), 'ok');
            // Chiudi & Fattura: la pagina della scheda aspetta il numero del documento e poi torna alla lista
            if(typeof scheda.dopo === 'function'){ try { scheda.dopo(tipo, b.getAttribute('data-sub')); } catch(e){} } }
          else { scrivi('Il collegamento con ProMEK non ha risposto: ricarica questa pagina e riprova.', '#B82020'); blocca(false); }
        } catch(e){
          scrivi('Non riesco a leggere la scheda: ' + ((e && e.message) || e) + '. Ricarica la pagina e riprova.', '#B82020'); blocca(false);
        }
      };
    });
  }

  // Documento salvato in ProMEK: l'estensione ne legge numero e data e li passa qui; si scrivono subito sulla scheda
  // (campo doc_promek + riga nelle note interne). Il controllo serale resta come rete di sicurezza.
  var _sbUltimo = null, _docFatti = {};
  function sbPagina(){ if(_sbUltimo) return _sbUltimo; try { return typeof _sb !== 'undefined' ? _sb : null; } catch(e){ return null; } }
  async function scriviDoc(p){
    if(!p || !p.id || !p.schedaId || !p.doc || !p.data || _docFatti[p.id]) return;
    var sb = sbPagina(); if(!sb) return;
    _docFatti[p.id] = 1;
    try {
      var r = await sb.rpc('doc_promek_scrivi', { p_scheda:p.schedaId, p_doc:p.doc, p_data:p.data });
      if(r.error || !r.data || !r.data.ok){
        delete _docFatti[p.id];
        // scheda che non esiste più: inutile riprovare
        if(r.data && r.data.errore === 'scheda non trovata') window.postMessage({ source:'pmk-gestionale', type:'PMK_DOC_FATTO', id:p.id }, location.origin);
        return;
      }
      window.postMessage({ source:'pmk-gestionale', type:'PMK_DOC_FATTO', id:p.id }, location.origin);
      avviso('Scheda ' + (r.data.numero || p.numero || '') + ': ' + p.doc + ' del ' + p.data.split('-').reverse().join('/'), 'ok');
      try { window.dispatchEvent(new CustomEvent('pmk-doc', { detail:{ schedaId:p.schedaId, doc:p.doc, data:p.data, doc_promek:r.data.doc_promek, doc_promek_data:r.data.doc_promek_data } })); } catch(e){}
    } catch(e){ delete _docFatti[p.id]; }
  }
  window.addEventListener('message', function(ev){
    if(ev.source !== window || !ev.data || ev.data.source !== 'pmk-ext' || ev.data.type !== 'PMK_DOC' || !Array.isArray(ev.data.pronti)) return;
    ev.data.pronti.forEach(scriviDoc);
  });
  // all'apertura della pagina: ci sono documenti letti mentre il gestionale era chiuso?
  function chiediDoc(){ if(collegato()) window.postMessage({ source:'pmk-gestionale', type:'PMK_DOC_CHIEDI' }, location.origin); }
  if(document.readyState === 'complete') setTimeout(chiediDoc, 1500); else window.addEventListener('load', function(){ setTimeout(chiediDoc, 1500); });

  window.PromekUI = { apri:apri, prepara:prepara, descrManodopera:descrManodopera, eRevisione:eRevisione, REVISIONE:REVISIONE, TIPI:TIPI };
})();
