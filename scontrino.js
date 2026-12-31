/* ============================================================
   SCONTRINO DALLA CASSA (Epson FP-81 II) — ACCESO il 31/12/2026
   Parte solo da «Chiudi & Fattura» della scheda; lista, dettaglio e
   annullo in scontrini.html. Lo usano Gianluca, Enrico e l'Ufficio.
   ACCESO è l'interruttore: con false non si vede e non stampa. Con &scontrino=prova
   nell'indirizzo della scheda si vede l'anteprima, senza stampare.
   Serve l'estensione 1.6.0. Da provare sulla cassa: carta, assegno,
   bonifico, sconto, acconto + saldo.
   Regole di Gianluca: solo IVA 22% (reparto 1); in testa marca e
   modello, targa, km; pagamento a rate: la scheda resta -CAA e gli
   scontrini di acconto dicono solo «ACCONTO»; con l'ultimo pagamento
   esce la descrizione completa, meno gli acconti già scontrinati.
   ============================================================ */
(function(){
  var ACCESO = true;
  var ABILITATI = ['Gianluca', 'Luca', 'Enrico', 'Ufficio'];   // Ufficio = officina.paghera@gmail.com (Gianluca, 31/12/2026)
  var IVA = 22, MAX_DESCR = 30, MAX_CENT = 0.05, ESTENSIONE = '1.6.0';
  var MODI = { carta:'Carta', contanti:'Contanti', assegno:'Assegno', bonifico:'Bonifico' };
  var SULLA_CARTA = { carta:'Pagamento elettronico', contanti:'Pagamento contante', assegno:'Pagamento contante (assegno)', bonifico:'Pagamento elettronico (bonifico)' };
  var A_SCHEDA = { carta:'pos', contanti:'contanti', assegno:'assegno', bonifico:'bonifico' };      // nomi usati dal riquadro «Pagamenti»
  var DA_SCHEDA = { pos:'carta', contanti:'contanti', assegno:'assegno', bonifico:'bonifico' };
  var A_DOCUMENTO = { carta:'bancomat', contanti:'contanti', assegno:'assegno', bonifico:'bonifico' };

  var r2 = function(n){ n = Number(n) || 0; return Math.round((n + (n >= 0 ? 1e-9 : -1e-9)) * 100) / 100; };
  function esc(s){ return String(s == null ? '' : s).replace(/[&<>"]/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]; }); }
  function num(n, d){ return (Number(n) || 0).toLocaleString('it-IT', { minimumFractionDigits:d == null ? 2 : d, maximumFractionDigits:d == null ? 2 : d }); }
  function euro(t){ t = String(t).replace(/[\s€]/g, ''); if(t.indexOf(',') >= 0) t = t.replace(/\./g, '').replace(',', '.'); return /^\d+(\.\d{1,2})?$/.test(t) ? r2(t) : NaN; }
  function gg(d){ return String(d || '').slice(0, 10).split('-').reverse().join('/'); }
  function oggi(){ var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function somma(l, f){ return r2(l.reduce(function(a, x){ return a + (Number(f(x)) || 0); }, 0)); }

  // ── Conti ──────────────────────────────────────────────────
  // Righe in testa: marca e modello (in scheda sono un campo solo), poi targa e km. Solo caratteri che la cassa stampa.
  function veicolo(v){
    var pulisci = function(t){ return String(t || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase(); };
    var km = parseInt(v.km, 10) || 0, targa = pulisci(v.targa).replace(/ /g, '');
    return [pulisci(v.modello).slice(0, MAX_DESCR).trim(), [targa && 'TARGA ' + targa, km > 0 && 'KM ' + String(km).replace(/\B(?=(\d{3})+$)/g, '.')].filter(Boolean).join('  ').slice(0, MAX_DESCR)].filter(Boolean);
  }

  // Dal lavoro preparato per ProMEK (prezzi senza IVA) alle righe della cassa (prezzi IVA compresa).
  // Se qualcosa non torna mette il motivo in "errori": con errori lo scontrino non si può emettere.
  function calcola(job){
    var errori = [], righe = [], netto = 0;
    function riga(descr, qty, prezzo, sconto){
      var p = r2(prezzo * (1 + IVA / 100)), q = Math.round((Number(qty) || 0) * 1000) / 1000;
      netto += (Number(qty) || 0) * prezzo * (1 - (Number(sconto) || 0) / 100);
      if(q <= 0 || p === 0) return;
      if(p < 0){ errori.push('Riga con prezzo negativo: ' + descr); return; }
      righe.push({ descrizione:String(descr || 'Ricambio').replace(/\s+/g, ' ').trim().slice(0, MAX_DESCR), qty:q, prezzo:p, importo:r2(q * p) });
    }
    (job.ricambi || []).forEach(function(x){
      if(x.iva != null && x.iva !== '' && Number(x.iva) !== IVA) errori.push('IVA ' + x.iva + '% su «' + x.descrizione + '»: la cassa è impostata solo per il 22%');
      riga(x.descrizione || x.codice, x.qty, x.prezzo, x.sconto);
    });
    (job.manodopera || []).forEach(function(x){ riga(x.descrizione || 'Manodopera', x.ore, x.prezzo, x.sconto); });
    var tutto = function(){ return somma(righe, function(x){ return x.importo; }); };
    var totale = r2(job.arrotonda != null ? job.arrotonda : job.totale), subtotale = tutto();
    if(!righe.length) errori.push('Non ci sono righe da stampare');
    if(totale <= 0) errori.push('Il totale è zero');
    // le righe (con i loro sconti) devono dare il totale della scheda: tolleranza di un centesimo a riga
    if(job.arrotonda == null && Math.abs(netto * (1 + IVA / 100) - totale) > 0.02 + 0.01 * righe.length)
      errori.push('Le righe fanno ' + num(netto * (1 + IVA / 100)) + ' € ma la scheda ' + num(totale) + ' €');
    // centesimi di arrotondamento: si mettono su una riga da un pezzo, così non compare uno sconto di 1 centesimo
    var diff = r2(totale - subtotale);
    if(righe.length && diff !== 0 && Math.abs(diff) <= MAX_CENT){
      var u = righe.filter(function(x){ return x.qty === 1 && x.prezzo > 1; }).pop();
      if(u){ u.prezzo = r2(u.prezzo + diff); u.importo = u.prezzo; subtotale = tutto(); diff = r2(totale - subtotale); }
    }
    if(diff > 0) errori.push('Mancano ' + num(diff) + ' € per arrivare al totale della scheda');
    return { righe:righe, subtotale:subtotale, sconto:diff < 0 ? r2(-diff) : 0, totale:totale, errori:errori };
  }

  // Situazione dei pagamenti segnati in scheda: quelli con "sco" hanno già lo scontrino, gli altri entrano nel prossimo.
  function situazione(totale, pagamenti){
    var l = (pagamenti || []).filter(function(p){ return r2(p.importo) !== 0; });
    var con = l.filter(function(p){ return p.sco; }), senza = l.filter(function(p){ return !p.sco; });
    var pagato = somma(l, function(p){ return p.importo; });
    return { con:con, senza:senza, pagato:pagato, scontrinato:somma(con, function(p){ return p.importo; }), daScontrinare:somma(senza, function(p){ return p.importo; }), resta:r2(totale - pagato) };
  }

  // Lo scontrino da emettere. nuovo = { carta, contanti, assegno, bonifico } = quello che il cliente paga adesso.
  function componi(s, pagamenti, nuovo, testa){
    var sit = situazione(s.totale, pagamenti), errori = s.errori.slice(), pag = { carta:0, contanti:0, assegno:0, bonifico:0 }, adesso = 0;
    Object.keys(MODI).forEach(function(k){ var v = r2(nuovo[k]); if(v < 0) errori.push('Importo negativo'); pag[k] = v; adesso = r2(adesso + v); });
    sit.senza.forEach(function(p){
      var k = DA_SCHEDA[p.metodo];
      if(!k || r2(p.importo) < 0) errori.push('Il pagamento di ' + num(p.importo) + ' € del ' + gg(p.data) + ' non ha una modalità valida: correggilo in «Pagamenti»');
      else pag[k] = r2(pag[k] + r2(p.importo));
    });
    if(adesso > r2(Math.max(0, sit.resta))) errori.push('Il cliente deve ancora ' + num(Math.max(0, sit.resta)) + ' €: ' + num(adesso) + ' € sono troppi');
    if(sit.resta < 0) errori.push('In scheda risulta pagato più del totale: controlla «Pagamenti»');
    var totale = r2(sit.daScontrinare + adesso), finito = r2(sit.pagato + adesso) >= s.totale;
    if(totale <= 0) errori.push('Scrivi quanto paga il cliente');
    var fase = !finito ? 'acconto' : (sit.con.length ? 'saldo' : 'unico');
    var acconto = fase === 'acconto';
    // un acconto per ogni scontrino già fatto (uno scontrino può avere più modi di pagamento)
    var perNumero = {}; sit.con.forEach(function(p){ perNumero[p.sco] = r2((perNumero[p.sco] || 0) + r2(p.importo)); });
    return { fase:fase, testa:testa || [],
      righe: acconto ? [{ descrizione:'ACCONTO', qty:1, prezzo:totale, importo:totale }] : s.righe,
      acconti: acconto ? [] : Object.keys(perNumero).map(function(n){ return { descrizione:'ACCONTO GIA PAGATO ' + n, importo:perNumero[n] }; }),
      sconto: acconto ? 0 : s.sconto, totale:totale, iva:r2(totale - totale / (1 + IVA / 100)), pag:pag, nuovo:nuovo, adesso:adesso, coperti:sit.senza,
      totaleScheda:s.totale, resta:r2(s.totale - sit.pagato - adesso), errori:errori };
  }

  // Disegno dello scontrino (anteprima e lista)
  function carta(d, numero, quando){
    var L = function(a, b, stile){ return '<div style="display:flex;justify-content:space-between;gap:12px;' + (stile || '') + '"><span>' + a + '</span><span style="white-space:nowrap">' + b + '</span></div>'; };
    var h = '<div style="text-align:center;margin-bottom:10px"><b>DOCUMENTO COMMERCIALE</b><br>di vendita o prestazione</div>';
    (d.testa || []).forEach(function(t){ h += '<div>' + esc(t) + '</div>'; });
    if((d.testa || []).length) h += '<div style="height:8px"></div>';
    d.righe.forEach(function(x){
      if(x.qty !== 1) h += '<div style="padding-left:24px">' + num(x.qty, 3) + ' x ' + num(x.prezzo) + '</div>';
      h += L(esc(x.descrizione), IVA + '%&nbsp;&nbsp;' + num(x.importo));
    });
    (d.acconti || []).forEach(function(a){ h += L(esc(a.descrizione), '-' + num(a.importo)); });
    if(d.sconto > 0) h += L('SUBTOTALE', num(r2(d.totale + d.sconto)), 'margin-top:6px') + L('SCONTO', '-' + num(d.sconto));
    h += L('TOTALE COMPLESSIVO', num(d.totale), 'margin-top:10px;font-weight:700;font-size:16px') + L('di cui IVA', num(d.iva)) + '<div style="height:10px"></div>';
    Object.keys(MODI).forEach(function(k){ if(d.pag[k] > 0) h += L(SULLA_CARTA[k], num(d.pag[k])); });
    if(numero) h += '<div style="text-align:center;margin-top:10px">' + esc(quando || '') + '<br>DOCUMENTO N. ' + esc(numero) + '</div>';
    return h;
  }

  // ── Collegamento con la cassa (estensione di Chrome) ───────
  function estensioneOk(){
    var v = (document.documentElement.getAttribute('data-pmk-ext') || '').split('.').map(Number), m = ESTENSIONE.split('.').map(Number);
    if(v.length < 2) return false;
    for(var i = 0; i < 3; i++){ if((v[i] || 0) !== m[i]) return (v[i] || 0) > m[i]; }
    return true;
  }
  // null = nessuna risposta: per un invio vuol dire «da controllare», mai «riprova»
  function chiedi(tipo, job, attesa){
    return new Promise(function(ok){
      var id = 'sco' + Date.now() + Math.random().toString(36).slice(2), t;
      function ascolta(ev){ if(ev.source !== window || !ev.data || ev.data.source !== 'pmk-ext' || ev.data.type !== 'SCO_ESITO' || ev.data.id !== id) return; fine(ev.data.r); }
      function fine(r){ clearTimeout(t); window.removeEventListener('message', ascolta); ok(r || null); }
      window.addEventListener('message', ascolta);
      window.postMessage({ source:'pmk-gestionale', type:tipo, id:id, job:job }, location.origin);
      t = setTimeout(function(){ fine(null); }, attesa || 90000);
    });
  }

  // ── Chi può ────────────────────────────────────────────────
  var _nome = null, _puo = false;
  async function accesso(sb){
    try { var r = await sb.rpc('mio_accesso'); _nome = r.data && r.data.nome || null; _puo = !r.error && !!r.data && r.data.ruolo === 'completo' && ABILITATI.indexOf(_nome) >= 0; } catch(e){ _puo = false; }
    return _puo;
  }
  function inProva(){ return new URLSearchParams(location.search).get('scontrino') === 'prova'; }
  function visibile(){ return _puo && (ACCESO || inProva()); }

  // ── Database ───────────────────────────────────────────────
  async function leggiScheda(sb, id){
    var r = await sb.from('rapportini').select('id,numero,numero_base,tipo,targa,modello,km,cliente_nome,note_interne,doc_promek,riepilogo_override').eq('id', id).single();
    if(r.error) throw r.error;
    return r.data;
  }
  function pagamentiDi(s){ var p = s.riepilogo_override && s.riepilogo_override.pagamenti; return Array.isArray(p) ? p : []; }
  function bloccata(s){
    if(!s.riepilogo_override || !Array.isArray(s.riepilogo_override.ricambi)) return 'La scheda non ha ancora il riepilogo: aprila, salvala e riprova.';
    var altri = String(s.doc_promek || '').split(' + ').filter(function(x){ return x && x.indexOf('Scontrino ') !== 0; });
    if(altri.length) return 'La scheda ha già un documento di ProMEK (' + altri.join(', ') + '): lo scontrino farebbe risultare l’incasso due volte.';
    return '';
  }
  // Scheda dopo uno scontrino o un annullo: suffisso, documento, nota
  function suffissoDi(totale, pagamenti){
    var sit = situazione(totale, pagamenti);
    return !(sit.con.length + sit.senza.length) ? 'CA' : (sit.resta > 0 ? 'CAA' : 'R');
  }
  async function aggiornaScheda(sb, id, cambia){
    var s = await leggiScheda(sb, id), rip = JSON.parse(JSON.stringify(s.riepilogo_override || {}));
    var c = cambia(s, rip); if(!c) return s;
    c.riepilogo_override = rip; c.numero = s.numero_base + '-' + c.tipo;
    var r = await sb.from('rapportini').update(c).eq('id', id).select('id').single();
    if(r.error) throw r.error;
    return Object.assign(s, c);
  }
  // Scontrino riuscito: prima la scheda, poi il documento. Se si interrompe a metà la riga resta «da controllare» e si rifà senza danni.
  async function registra(sb, doc, esito){
    var d = doc.contenuto;
    await aggiornaScheda(sb, doc.scheda_id, function(s, rip){
      var l = Array.isArray(rip.pagamenti) ? rip.pagamenti : [], voce = 'Scontrino ' + esito.numero;
      if(l.some(function(p){ return p.sco === esito.numero; })) return null;
      // solo i pagamenti che erano nell'anteprima: uno segnato dopo entrerà nel prossimo scontrino
      (d.coperti || []).forEach(function(c){ var p = l.filter(function(x){ return !x.sco && x.data === c.data && r2(x.importo) === r2(c.importo) && x.metodo === c.metodo; })[0]; if(p) p.sco = esito.numero; });
      Object.keys(MODI).forEach(function(k){ var v = r2(d.nuovo[k]); if(v > 0) l.push({ data:esito.data, importo:v, metodo:A_SCHEDA[k], nota:'', sco:esito.numero }); });
      l.sort(function(x, y){ return String(x.data).localeCompare(String(y.data)); });
      rip.pagamenti = l;
      return { tipo:d.fase === 'acconto' ? 'CAA' : 'R', doc_promek:[s.doc_promek, voce].filter(Boolean).join(' + '), doc_promek_data:esito.data,
        note_interne:[String(s.note_interne || '').replace(/\s+$/, ''), voce + ' del ' + gg(esito.data) + ': € ' + num(d.totale) + (d.fase === 'acconto' ? ' (acconto)' : d.fase === 'saldo' ? ' (saldo)' : '')].filter(Boolean).join('\n') };
    });
    var a = await sb.from('documenti').update({ stato:'emesso', numero_scontrino_fiscale:esito.numero, data:esito.data, ora:esito.ora || null, emesso_at:new Date().toISOString(),
      data_scontrino_fiscale:new Date(esito.data + 'T' + (esito.ora || '00:00') + ':00').toISOString(), print_error:null, print_error_at:null, print_raw_output:esito.grezzo || null }).eq('id', doc.id).select('id').single();
    if(a.error) throw a.error;
  }
  async function daControllare(sb, id, testo, campo){
    var c = { print_error:testo, print_error_at:new Date().toISOString() }; if(campo) c.stato = campo;
    await sb.from('documenti').update(c).eq('id', id);
  }
  async function nonStampato(sb, id, testo){
    var r = await sb.from('documenti').update({ stato:'annullato', annullato_at:new Date().toISOString(), annullato_motivo:'Non stampato: ' + testo, print_error:null }).eq('id', id).in('stato', ['in_stampa', 'errore_stampa']).select('id');
    if(r.error) throw r.error;
  }

  // Emissione. La riga in «documenti» si scrive PRIMA di stampare: il database ne ammette una sola in corso per scheda.
  async function emetti(sb, schedaId, d, vista){
    if(!ACCESO) throw new Error('Il collegamento con la cassa è spento.');
    if(!_puo) throw new Error('Questo accesso non può fare scontrini.');
    if(!estensioneOk()) throw new Error('Su questo PC l’estensione non è aggiornata: ricaricala da chrome://extensions, poi ricarica questa pagina.');
    if(d.errori.length) throw new Error(d.errori[0]);
    var st = await chiedi('SCO_STATO', null, 40000);
    if(!st || !st.pronta) throw new Error(st && st.errore || 'Il collegamento con la cassa non risponde: ricarica la pagina e riprova.');
    var doc, r;
    for(var giro = 0; giro < 3; giro++){
      var u = await sb.from('documenti').select('numero_base').order('numero_base', { ascending:false }).limit(1);
      if(u.error) throw u.error;
      var base = (u.data && u.data[0] && Number(u.data[0].numero_base) || 0) + 1, usati = Object.keys(MODI).filter(function(k){ return d.pag[k] > 0; });
      r = await sb.from('documenti').insert({ numero:'SC-' + base, numero_base:base, tipo:'scontrino', fase:d.fase, data:oggi(), scheda_id:schedaId, cliente_nome:vista.cliente_nome || null, veicolo_targa:vista.targa || null, veicolo_modello:vista.modello || null, veicolo_km:parseInt(vista.km, 10) || null,
        totale:d.totale, iva:d.iva, imponibile:r2(d.totale - d.iva), metodo_pagamento:usati.length > 1 ? 'misto' : A_DOCUMENTO[usati[0]], stato:'in_stampa', print_started_at:new Date().toISOString(), print_attempts:1, contenuto:d }).select('*').single();
      if(!r.error) break;
      if(!/uq_documenti_numero/.test(r.error.message || '')) break;
    }
    if(r.error) throw new Error(r.error.code === '23505' ? 'Per questa scheda c’è già uno scontrino in corso, da controllare o già fatto: guarda nella lista scontrini.' : r.error.message);
    doc = r.data;
    // ora che nessun altro può emettere per questa scheda: è ancora come quando si è vista l'anteprima?
    var ora = null; try { ora = await leggiScheda(sb, schedaId); } catch(e){}
    if(!ora || bloccata(ora) || JSON.stringify(pagamentiDi(ora)) !== JSON.stringify(pagamentiDi(vista))){
      await nonStampato(sb, doc.id, 'la scheda è cambiata nel frattempo');
      throw new Error('Nel frattempo la scheda è cambiata: chiudi questa finestra e riprova. Non è stato stampato niente.');
    }
    var e = await chiedi('SCO_EMETTI', { chiave:doc.id, righe:d.righe, acconti:d.acconti, sconto:d.sconto, totale:d.totale, pag:d.pag, testa:d.testa });
    return concludi(sb, doc, e);
  }
  // esito: { fatto:true, numero } | { fatto:false, stampato:'no'|'forse', testo }
  async function concludi(sb, doc, e){
    if(e && e.inviato === false){ await nonStampato(sb, doc.id, e.errore || ''); return { fatto:false, stampato:'no', testo:e.errore }; }
    if(!e || !e.ok){
      var t = e && e.errore || 'Nessuna risposta dal collegamento con la cassa.';
      await daControllare(sb, doc.id, t, 'errore_stampa');
      return { fatto:false, stampato:'forse', testo:t };
    }
    try { await registra(sb, doc, e); }
    catch(x){ try { await daControllare(sb, doc.id, 'Lo scontrino ' + e.numero + ' è uscito, ma la scheda non si è aggiornata.', 'errore_stampa'); } catch(y){} return { fatto:true, numero:e.numero, avviso:'Lo scontrino è uscito, ma la scheda non si è aggiornata (' + (x.message || x) + '). Apri la lista scontrini: si sistema da lì.' }; }
    return { fatto:true, numero:e.numero };
  }

  // Si annulla solo nel giorno dello scontrino, fino a mezzanotte (Gianluca, 31/12/2026). Lo stesso blocco è nel database, con l'ora del server.
  function annullabile(doc){ return String(doc.data || '').slice(0, 10) === oggi(); }
  function perche(doc){ return 'Lo scontrino ' + (doc.numero_scontrino_fiscale || '') + ' è del ' + gg(doc.data) + ': si poteva annullare solo quel giorno, fino a mezzanotte.'; }

  // Annullo. cosa = 'rifare' (il pagamento resta in scheda, senza scontrino) | 'restituiti' (il pagamento si toglie dalla scheda)
  async function annulla(sb, doc, cosa){
    if(!ACCESO) throw new Error('Il collegamento con la cassa è spento.');
    if(!_puo) throw new Error('Questo accesso non può annullare scontrini.');
    if(!annullabile(doc)) throw new Error(perche(doc));
    if(!estensioneOk()) throw new Error('Su questo PC l’estensione non è aggiornata: ricaricala da chrome://extensions, poi ricarica questa pagina.');
    var dopo = await sb.from('documenti').select('id,numero_scontrino_fiscale').eq('scheda_id', doc.scheda_id).eq('tipo', 'scontrino').neq('stato', 'annullato').gt('numero_base', doc.numero_base);
    if(dopo.error) throw dopo.error;
    if(dopo.data.length) throw new Error('Per questa scheda c’è uno scontrino più recente (' + (dopo.data[0].numero_scontrino_fiscale || 'da controllare') + '): va annullato prima quello.');
    var st = await chiedi('SCO_STATO', null, 40000);
    if(!st || !st.pronta) throw new Error(st && st.errore || 'Il collegamento con la cassa non risponde: ricarica la pagina e riprova.');
    var n = (doc.print_attempts || 1) + 1;
    var r = await sb.from('documenti').update({ print_attempts:n, annullo:{ cosa:cosa, da:_nome, chiave:doc.id + ':annullo:' + n }, print_error:'Annullo mandato alla cassa, da controllare', print_error_at:new Date().toISOString() })
      .eq('id', doc.id).eq('stato', 'emesso').is('print_error', null).select('*');
    if(r.error) throw r.error;
    if(!r.data.length) throw new Error('Questo scontrino è già stato annullato o è da controllare: ricarica la lista.');
    var e = await chiedi('SCO_ANNULLA', { chiave:r.data[0].annullo.chiave, numero:doc.numero_scontrino_fiscale, data:doc.data, totale:doc.totale });
    return concludiAnnullo(sb, r.data[0], e);
  }
  async function concludiAnnullo(sb, doc, e){
    if(e && e.inviato === false){ var x = await sb.from('documenti').update({ print_error:null, print_error_at:null, annullo:null }).eq('id', doc.id); if(x.error) throw x.error; return { fatto:false, stampato:'no', testo:e.errore }; }
    if(!e || !e.ok){ var t = 'Annullo da controllare: ' + (e && e.errore || 'nessuna risposta dalla cassa.'); await daControllare(sb, doc.id, t); return { fatto:false, stampato:'forse', testo:t }; }
    await registraAnnullo(sb, doc, e);
    return { fatto:true, numero:e.numero };
  }
  async function registraAnnullo(sb, doc, e){
    var cosa = doc.annullo && doc.annullo.cosa, n = doc.numero_scontrino_fiscale;
    // prima la scheda, poi il documento: se qualcosa si interrompe la riga resta «da controllare» e si può rifare
    await aggiornaScheda(sb, doc.scheda_id, function(s, rip){
      var l = Array.isArray(rip.pagamenti) ? rip.pagamenti : [], voce = 'Scontrino ' + n;
      if(!l.some(function(p){ return p.sco === n; }) && String(s.doc_promek || '').split(' + ').indexOf(voce) < 0) return null;
      if(cosa === 'restituiti') l = l.filter(function(p){ return p.sco !== n; });
      else l.forEach(function(p){ if(p.sco === n) delete p.sco; });
      if(l.length) rip.pagamenti = l; else delete rip.pagamenti;
      var docs = String(s.doc_promek || '').split(' + ').filter(function(v){ return v && v !== voce; });
      return { tipo:suffissoDi(doc.contenuto.totaleScheda, l), doc_promek:docs.join(' + ') || null, doc_promek_data:docs.length ? s.doc_promek_data : null,
        note_interne:[String(s.note_interne || '').replace(/\s+$/, ''), voce + ' ANNULLATO con il documento ' + e.numero + ' del ' + gg(e.data) + (cosa === 'restituiti' ? ' (soldi restituiti)' : '')].filter(Boolean).join('\n') };
    });
    var r = await sb.from('documenti').update({ stato:'annullato', annullato_at:new Date().toISOString(), annullato_motivo:'Annullato con il documento ' + e.numero + ' del ' + gg(e.data),
      annullo:Object.assign({}, doc.annullo, { numero:e.numero, data:e.data, ora:e.ora || '' }), print_error:null, print_error_at:null }).eq('id', doc.id);
    if(r.error) throw r.error;
  }

  // ── Finestra ───────────────────────────────────────────────
  function chiudi(){ var o = document.getElementById('scoOverlay'); if(o && !o.dataset.occupata) o.remove(); }
  function finestra(titolo){
    var v = document.getElementById('scoOverlay'); if(v) v.remove();
    var o = document.createElement('div');
    o.id = 'scoOverlay';
    o.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:900;display:flex;align-items:center;justify-content:center;font-family:inherit';
    o.innerHTML = '<div role="dialog" aria-modal="true" style="background:#FFF;border-radius:10px;width:min(480px,calc(100vw - 32px));max-height:92vh;overflow:auto;box-shadow:0 20px 60px rgba(0,0,0,.3)">' +
      '<div style="padding:16px 20px;border-bottom:1px solid #DDD9D2;display:flex;justify-content:space-between;align-items:center"><span id="scoTit" style="font-size:17px;font-weight:700">' + esc(titolo) + '</span>' +
      '<button type="button" id="scoX" aria-label="Chiudi" style="background:none;border:none;font-size:22px;cursor:pointer;color:#706C65;line-height:1">×</button></div>' +
      '<div id="scoCorpo" style="padding:18px 20px;display:flex;flex-direction:column;gap:12px;font-size:14px"></div></div>';
    document.body.appendChild(o);
    o.addEventListener('click', function(ev){ if(ev.target === o) chiudi(); });
    document.getElementById('scoX').onclick = chiudi;
    return o;
  }
  var GIALLO = 'background:#FFF3C4;border:1px solid #E0B400;', ROSSO = 'background:#FDECEC;border:1px solid #E3A3A3;color:#B82020;', VERDE = 'background:#E3F4E8;border:1px solid #8CC79E;color:#1F7A35;';
  function nota(stile, html){ return '<div style="' + stile + 'border-radius:6px;padding:10px 12px;font-size:13px;line-height:1.45">' + html + '</div>'; }

  // op = { prima: salva la scheda, dopo: la scheda è chiusa, torna alla lista }
  async function apri(sb, schedaId, op){
    op = op || {};
    var o = finestra('Scontrino'), corpo = document.getElementById('scoCorpo'), s, vista, testa;
    corpo.textContent = 'Leggo la scheda…';
    try {
      if(op.prima) await op.prima();
      var job = await window.PromekUI.prepara(sb, schedaId, 'dnf', '-');
      s = calcola(job); vista = await leggiScheda(sb, schedaId); testa = veicolo(vista);
    } catch(e){ corpo.innerHTML = nota(ROSSO, 'Non riesco a leggere la scheda: ' + esc(e && e.message || e)); return; }
    if(!document.body.contains(o)) return;
    document.getElementById('scoTit').textContent = 'Scontrino · scheda ' + (vista.numero || '');
    var no = bloccata(vista); if(no){ corpo.innerHTML = nota(ROSSO, esc(no)); return; }
    var sit = situazione(s.totale, pagamentiDi(vista)), resta = Math.max(0, sit.resta);
    var tasto = function(classe, chiave, testo){ return '<button type="button" class="' + classe + '" data-m="' + chiave + '" style="flex:1 1 90px;padding:11px 6px;border:2px solid #1A1A1A;border-radius:8px;font-size:14px;font-weight:700;cursor:pointer;background:#FFF;color:#1A1A1A">' + testo + '</button>'; };
    var campo = 'style="width:110px;padding:8px;border:1px solid #DDD9D2;border-radius:6px;font-size:15px" type="text" inputmode="decimal"';
    corpo.innerHTML =
      (ACCESO ? '' : nota(GIALLO, '<b>Prova: il collegamento con la cassa è spento.</b> Qui si vede solo come uscirebbe lo scontrino.')) +
      (sit.pagato ? nota('background:#F4F2EE;border:1px solid #DDD9D2;', 'Totale scheda <b>€ ' + num(s.totale) + '</b> · già pagato <b>€ ' + num(sit.pagato) + '</b> · resta <b>€ ' + num(resta) + '</b>' +
        (sit.daScontrinare ? '<br>Di quello già pagato, € ' + num(sit.daScontrinare) + ' non hanno ancora lo scontrino: entrano in questo.' : '')) : '') +
      (resta > 0 ? '<div style="font-weight:600">Quanto paga adesso?</div><div style="display:flex;gap:8px">' + tasto('scoQ', 'tutto', (sit.pagato ? 'Il saldo' : 'Tutto') + '<br>€ ' + num(resta)) + tasto('scoQ', 'acconto', 'Un acconto<br><span style="font-weight:400">resta -CAA</span>') + '</div>' +
        '<label id="scoAcc" style="display:none;align-items:center;gap:8px">Acconto € <input id="scoImporto" ' + campo + '></label>' +
        '<div style="font-weight:600">Come paga?</div><div style="display:flex;gap:8px;flex-wrap:wrap">' + Object.keys(MODI).map(function(k){ return tasto('scoM', k, MODI[k]); }).join('') + tasto('scoM', 'diviso', 'Più modi') + '</div>' +
        '<div id="scoDiv" style="display:none;grid-template-columns:1fr 1fr;gap:8px">' + Object.keys(MODI).map(function(k){ return '<label style="display:flex;align-items:center;justify-content:space-between;gap:6px">' + MODI[k] + ' € <input class="scoImp" data-m="' + k + '" ' + campo + '></label>'; }).join('') + '</div>' : '') +
      '<div id="scoFoglio" style="font-family:monospace;font-size:13px;line-height:1.5;border:1px dashed #9A9690;border-radius:4px;padding:14px;background:#FCFBF9"></div>' +
      '<div id="scoMsg" role="status" style="display:flex;flex-direction:column;gap:8px"></div>' +
      '<button type="button" id="scoVai" style="padding:14px;border:none;border-radius:8px;font-size:16px;font-weight:700"></button>';
    var quanto = 'tutto', modo = 'carta', d;
    var tutti = function(c, f){ Array.prototype.forEach.call(o.querySelectorAll(c), f); }, vai = document.getElementById('scoVai'), msg = document.getElementById('scoMsg');
    function mostra(){
      var errori = [], imp = resta, nuovo = { carta:0, contanti:0, assegno:0, bonifico:0 };
      if(resta > 0){
        if(quanto === 'acconto'){ imp = euro(document.getElementById('scoImporto').value); if(isNaN(imp) || imp <= 0){ errori.push('Scrivi l’importo dell’acconto'); imp = 0; } else if(imp >= resta) errori.push('È tutto quello che resta: scegli «' + (sit.pagato ? 'Il saldo' : 'Tutto') + '»'); }
        if(modo !== 'diviso') nuovo[modo] = imp;
        else {
          var tot = 0; tutti('.scoImp', function(c){ var v = c.value.trim() ? euro(c.value) : 0; if(isNaN(v)) errori.push('Importo non valido: ' + MODI[c.getAttribute('data-m')]); else { nuovo[c.getAttribute('data-m')] = v; tot = r2(tot + v); } });
          if(imp && !errori.length && tot !== imp) errori.push('I pagamenti fanno € ' + num(tot) + ' invece di € ' + num(imp));
        }
        tutti('.scoQ, .scoM', function(b){ var si = b.getAttribute('data-m') === (b.className === 'scoQ' ? quanto : modo); b.style.background = si ? '#1A1A1A' : '#FFF'; b.style.color = si ? '#FFF' : '#1A1A1A'; b.setAttribute('aria-pressed', si); });
        document.getElementById('scoAcc').style.display = quanto === 'acconto' ? 'flex' : 'none';
        document.getElementById('scoDiv').style.display = modo === 'diviso' ? 'grid' : 'none';
      }
      d = componi(s, pagamentiDi(vista), nuovo, testa);
      d.errori = errori.length ? errori.concat(s.errori) : d.errori;
      document.getElementById('scoFoglio').innerHTML = carta(d);
      msg.innerHTML = d.errori.map(function(e){ return nota(ROSSO, esc(e)); }).join('') + (!d.errori.length && d.fase === 'acconto' ? nota(GIALLO, 'Dopo questo acconto restano <b>€ ' + num(d.resta) + '</b>: la scheda resta <b>-CAA</b>.') : '');
      var puo = ACCESO && !d.errori.length;
      vai.disabled = !puo; vai.textContent = ACCESO ? 'Emetti scontrino € ' + num(d.totale) : 'Emetti scontrino (spento)';
      vai.style.background = puo ? '#1F7A35' : '#DDD9D2'; vai.style.color = puo ? '#FFF' : '#706C65'; vai.style.cursor = puo ? 'pointer' : 'default';
    }
    tutti('.scoQ', function(b){ b.onclick = function(){ quanto = b.getAttribute('data-m'); mostra(); if(quanto === 'acconto') document.getElementById('scoImporto').focus(); }; });
    tutti('.scoM', function(b){ b.onclick = function(){ modo = b.getAttribute('data-m'); mostra(); }; });
    tutti('#scoImporto, .scoImp', function(c){ c.oninput = mostra; });
    vai.onclick = async function(){
      if(vai.disabled) return;
      tutti('button, input', function(b){ b.disabled = true; }); o.dataset.occupata = '1';
      vai.textContent = 'Stampo…'; msg.innerHTML = '';
      var e;
      try { e = await emetti(sb, schedaId, d, vista); }
      catch(x){ e = { fatto:false, stampato:'no', testo:x.message || String(x) }; }
      delete o.dataset.occupata; document.getElementById('scoX').disabled = false;
      if(e.fatto){
        vai.textContent = 'Scontrino ' + e.numero; msg.innerHTML = nota(e.avviso ? GIALLO : VERDE, e.avviso ? esc(e.avviso) : 'Uscito lo scontrino <b>' + esc(e.numero) + '</b>. ' + (d.fase === 'acconto' ? 'Scheda -CAA, restano € ' + num(d.resta) + '.' : 'Scheda chiusa -R.'));
        if(op.dopo) op.dopo(d.fase === 'acconto' ? 'CAA' : 'R');
      } else if(e.stampato === 'forse'){
        vai.textContent = 'Da controllare';
        msg.innerHTML = nota(ROSSO, '<b>Guarda la cassa: lo scontrino potrebbe essere uscito.</b><br>' + esc(e.testo) + '<br>Non rifarlo: apri la <a href="scontrini.html">lista scontrini</a> e segna se il foglietto è uscito.');
      } else {
        msg.innerHTML = nota(ROSSO, '<b>Non è stato stampato niente.</b><br>' + esc(e.testo)); vai.textContent = 'Chiudi e riprova'; vai.disabled = false; vai.style.background = '#1A1A1A'; vai.onclick = chiudi;
      }
    };
    mostra();
  }

  window.ScontrinoUI = { ACCESO:ACCESO, MODI:MODI, calcola:calcola, componi:componi, situazione:situazione, suffissoDi:suffissoDi, veicolo:veicolo, carta:carta, accesso:accesso, puo:function(){ return _puo; }, visibile:visibile, chiedi:chiedi, apri:apri,
    concludi:concludi, concludiAnnullo:concludiAnnullo, registra:registra, registraAnnullo:registraAnnullo, annulla:annulla, annullabile:annullabile, perche:perche, emetti:emetti, nonStampato:nonStampato, finestra:finestra, chiudi:chiudi, nota:nota, GIALLO:GIALLO, ROSSO:ROSSO, VERDE:VERDE, num:num, gg:gg, esc:esc };
  // nella pagina della scheda: si legge subito chi è entrato, così il tasto c'è già quando serve
  try { if(typeof _sb !== 'undefined' && document.getElementById('btnChiudiFattura')) accesso(_sb); } catch(e){}
})();
