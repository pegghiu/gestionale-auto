/* ============================================================
   INVIO VERO, ESITO E COPIA DI CORTESIA (01/01/2027), dalla lista fatture.
   Si usa solo con la serie accesa (fatture_serie.attiva) e con il token vero (funzione «fattura-invia»).
   Ordine: controlli sul file → numero dal database (fattura_numera) → file con il numero → invio.
   Se Openapi rifiuta, il numero resta di quella fattura e si riusa.
   ============================================================ */
(function(){
  var TRASMITTENTE = '10442360961';          // canale di Openapi (dalla sua documentazione e dalla prova del 01/01/2027)
  var PAG = { bonifico:'bonifico', bancomat:'carta', contanti:'contanti', assegno:'assegno', riba:'riba' };
  var PAGT = { bonifico:'Bonifico', bancomat:'Carta', contanti:'Contanti', assegno:'Assegno', riba:'RiBa', misto:'Misto' };
  function esc(s){ return String(s == null ? '' : s).replace(/[&<>"]/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]; }); }
  function eur(n){ return (Number(n) || 0).toLocaleString('it-IT', { minimumFractionDigits:2, maximumFractionDigits:2 }) + ' €'; }
  function gg(d){ return String(d || '').slice(0, 10).split('-').reverse().join('/'); }
  function caso(n){ var s = ''; while(s.length < n) s += '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ'[Math.floor(Math.random() * 34)]; return s; }
  function margine(d){ return (d.serie === 'NC' ? d.rif_serie : d.serie) === 'C'; }

  function file(d, numero){
    var k = d.contenuto || {}, nome = String(d.cliente_nome || '').trim();
    var stesso = k.cliente_nome1 && k.cliente_cognome && [k.cliente_cognome + ' ' + k.cliente_nome1, k.cliente_nome1 + ' ' + k.cliente_cognome].map(function(x){ return x.trim().toUpperCase(); }).indexOf(nome.toUpperCase()) >= 0;
    var c = { tipo:d.cliente_piva ? 'b2b' : 'b2c', nome:stesso ? k.cliente_nome1 : '', cognome:stesso ? k.cliente_cognome : '', ragione_sociale:nome, piva:d.cliente_piva, cf:d.cliente_cf, indirizzo:d.cliente_indirizzo, cap:d.cliente_cap, comune:d.cliente_citta, provincia:d.cliente_provincia, codice_sdi:d.cliente_sdi, pec:d.cliente_pec };
    var kp = k.pagamento || {}, job = { margine:margine(d), totale:d.totale, iva:d.iva, ricambi:(k.righe || []).map(function(x){ return { testo:x.testo, codice:x.codice || '', descrizione:x.descrizione, qty:x.qty, prezzo:x.prezzo, sconto:x.sconto, um:x.um }; }), numero:k.scheda_numero };
    if(k.finale != null && Math.abs(k.finale - d.totale) < 0.005) job.arrotonda = d.totale;      // dalla scheda: il totale è quello della scheda, al centesimo
    return window.FatturaXml.genera(job, c, { trasmittente:TRASMITTENTE, numero:numero, data:d.data, progressivo:caso(5), pagamento:d.tipo_doc === 'TD04' ? '' : PAG[d.metodo_pagamento] || '', scadenza:kp.scadenza, iban:kp.iban, abi:kp.abi, cab:kp.cab,
      veicolo:{ modello:d.veicolo_modello, targa:d.veicolo_targa, km:d.veicolo_km }, nota:d.tipo_doc === 'TD04' ? { numero:d.rif_numero, data:d.rif_data } : null });
  }
  // vendite: il regime va dichiarato e deve andare d'accordo con la serie
  function regime(d){
    if(d.tipo_doc === 'TD04' || (d.serie !== 'V' && d.serie !== 'C')) return '';
    var r = (d.contenuto || {}).vendita && d.contenuto.vendita.regime;
    if(!r) return 'Apri la bozza e scegli se il veicolo si vende con IVA o a margine';
    return (r === 'margine') === (d.serie === 'C') ? '' : 'Il veicolo è segnato «' + (r === 'margine' ? 'a margine' : 'con IVA') + '» ma la fattura è -' + d.serie;
  }
  async function leggi(sb, id){ var r = await sb.from('documenti').select('*').eq('id', id).single(); if(r.error) throw new Error('Fattura non letta: ' + r.error.message); return r.data; }
  async function chiama(sb, corpo){
    var r = await sb.functions.invoke('fattura-invia', { body:corpo });
    if(r.error){ var t = null; try { t = await r.error.context.json(); } catch(e){} throw new Error(t && t.errore || 'Nessuna risposta dall’invio. Ricarica la pagina e guarda lo stato prima di riprovare'); }
    if(!r.data || !r.data.ok) throw new Error(r.data && r.data.errore || 'Risposta vuota');
    return r.data;
  }

  async function apri(opz){
    var partita = false, sb = opz.sb, d = await leggi(sb, opz.id), e = file(d, d.numero_base > 0 ? window.FatturaNuova.numero(d.numero_base, d.serie) : '1'), gia = document.getElementById('fiOver'); if(gia) gia.remove();
    var rg = regime(d); if(rg) e.errori.unshift(rg);
    var nc = d.tipo_doc === 'TD04', o = document.createElement('div'); o.id = 'fiOver';
    o.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:930;display:flex;align-items:center;justify-content:center;padding:16px;overflow:auto';
    var B = 'font:600 15px Helvetica Neue,Arial,sans-serif;padding:10px 18px;border-radius:6px;min-height:44px;cursor:pointer;';
    o.innerHTML = '<div role="dialog" aria-modal="true" aria-label="Invia la fattura" style="background:#FFF;border-radius:10px;padding:20px;width:min(520px,100%);font-size:15px;display:flex;flex-direction:column;gap:12px"><b style="font-size:18px">Invia ' + (nc ? 'la nota di credito' : 'la fattura') + ' allo SdI</b>' +
      '<div><b>' + esc(d.cliente_nome) + '</b><br>' + esc([d.cliente_piva && 'P.IVA ' + d.cliente_piva, d.cliente_cf && 'C.F. ' + d.cliente_cf].filter(Boolean).join(' · ')) + '<br>' + (d.numero_base > 0 ? 'Numero ' + esc(window.FatturaNuova.numero(d.numero_base, d.serie)) + ' del ' : 'Numero nuovo ' + (d.serie === 'F' ? 'officina' : '-' + esc(d.serie)) + ', data ') + gg(d.data) + '<br>Totale <b>' + eur(d.totale) + '</b>' + (d.metodo_pagamento ? ' · ' + esc(PAGT[d.metodo_pagamento]) : '') + '</div>' +
      '<div style="border-radius:6px;padding:10px 12px;font-weight:600;' + (margine(d) ? 'background:#FFF4E5;border:1px solid #F0C27A">A MARGINE: senza IVA' : 'background:#E1E9FB;border:1px solid #A9BEEB">CON IVA 22%: imponibile ' + eur(d.imponibile) + ' + IVA ' + eur(d.iva)) + '</div>' +
      (e.errori.length ? '<div style="background:#FBE9E9;border:1px solid #E3A9A9;color:#8C1D1D;border-radius:6px;padding:10px 12px">' + e.errori.map(function(x){ return '• ' + esc(x); }).join('<br>') + '</div>' : '') +
      (e.avvisi.length ? '<div style="background:#FFF4E5;border:1px solid #F0C27A;border-radius:6px;padding:10px 12px">' + e.avvisi.map(function(x){ return '• ' + esc(x); }).join('<br>') + '</div>' : '') +
      '<div style="color:#706C65;font-size:13px">Dopo l’invio non si modifica più: si corregge solo con una nota di credito.</div><div id="fiMsg" role="status"></div>' +
      '<div style="display:flex;gap:10px;justify-content:flex-end"><button type="button" id="fiX" style="' + B + 'background:#FFF;border:1px solid #C4C0B8">Annulla</button><button type="button" id="fiVia" style="' + B + 'background:#E85A00;border:1px solid #E85A00;color:#FFF"' + (e.errori.length ? ' disabled' : '') + '>Invia adesso</button></div></div>';
    document.body.appendChild(o);
    var $ = function(i){ return o.querySelector('#' + i); }, msg = function(t, ok){ $('fiMsg').textContent = t; $('fiMsg').style.color = ok ? '#1F7A35' : '#8C1D1D'; };
    $('fiX').onclick = function(){ o.remove(); opz.dopo(partita); };
    $('fiVia').onclick = async function(){
      var b = this; b.disabled = $('fiX').disabled = true; msg('Invio in corso…', true);
      try {
        await chiama(sb, { azione:'pronto', id:d.id });
        var n = await sb.rpc('fattura_numera', { p_id:d.id, p_data:d.data });
        if(n.error) throw new Error('Numero non assegnato: ' + n.error.message);
        if(!n.data.ok) throw new Error(n.data.errore);
        var f = await leggi(sb, d.id), x = file(f, n.data.numero);      // si rilegge: parte quello che è salvato
        if(regime(f)) throw new Error(regime(f)); if(x.errori.length) throw new Error(x.errori.join('; '));
        var r = await chiama(sb, { azione:'invia', id:d.id, xml:x.xml }); partita = true;
        msg((nc ? 'Nota di credito ' : 'Fattura ') + r.numero + ' inviata. L’esito dello SdI compare nella lista.', true); b.hidden = true;
      } catch(err){ msg(err.message || String(err)); }                   // per riprovare si riapre dalla lista, con lo stato aggiornato
      $('fiX').disabled = false; $('fiX').textContent = 'Chiudi'; $('fiX').focus();
    };
    $('fiX').focus();
  }

  function copia(d){
    var k = d.contenuto || {}, mg = margine(d), nc = d.tipo_doc === 'TD04';
    return '<!DOCTYPE html><html lang="it"><meta charset="utf-8"><title>' + (nc ? 'Nota di credito ' : 'Fattura ') + esc(window.FatturaNuova.numero(d.numero_base, d.serie)) + '</title><style>@page{margin:15mm}body{font:12pt Helvetica Neue,Arial,sans-serif;color:#1A1A1A;max-width:180mm;margin:10mm auto}table{width:100%;border-collapse:collapse;margin:8mm 0}th{text-align:left;border-bottom:1.5px solid #1A1A1A;font-size:10pt;padding:4px}td{border-bottom:1px solid #DDD;padding:6px 4px;vertical-align:top}.r{text-align:right;white-space:nowrap}.due{display:flex;justify-content:space-between;gap:10mm}.p{font-size:10pt;color:#555}h1{font-size:16pt;margin:8mm 0 2mm}tr{break-inside:avoid}</style><body>' +
      '<div class="due"><div><b>PAGHERA AUTO S.R.L.</b><br>Via Medole 81<br>46043 Castiglione delle Stiviere (MN)<br>P.IVA 02630620207 · REA MN 267899</div><div><span class="p">Cliente</span><br><b>' + esc(d.cliente_nome) + '</b><br>' + esc(d.cliente_indirizzo) + '<br>' + esc([window.FatturaXml.cap(d.cliente_cap), d.cliente_citta, d.cliente_provincia && '(' + d.cliente_provincia + ')'].filter(Boolean).join(' ')) + '<br>' + esc([d.cliente_piva && 'P.IVA ' + d.cliente_piva, d.cliente_cf && 'C.F. ' + d.cliente_cf].filter(Boolean).join(' · ')) + '</div></div>' +
      '<h1>' + (nc ? 'Nota di credito' : 'Fattura') + ' n. ' + esc(window.FatturaNuova.numero(d.numero_base, d.serie)) + ' del ' + gg(d.data) + '</h1>' + (nc ? '<div>Su fattura ' + esc(d.rif_numero) + ' del ' + gg(d.rif_data) + '</div>' : '') +
      '<div>' + esc([d.veicolo_modello, d.veicolo_targa && 'Targa ' + d.veicolo_targa, d.veicolo_km && 'Km ' + d.veicolo_km].filter(Boolean).join(' · ')) + '</div>' +
      '<table><tr><th>Descrizione</th><th class="r">Q.tà</th><th class="r">Prezzo</th><th class="r">Sconto</th><th class="r">Importo</th></tr>' + (k.righe || []).map(function(x){ return x.testo ? '<tr><td colspan="5">' + esc(x.descrizione) + '</td></tr>' : '<tr><td>' + esc(x.descrizione) + '</td><td class="r">' + String(x.qty).replace('.', ',') + '</td><td class="r">' + eur(x.prezzo) + '</td><td class="r">' + (x.sconto ? String(x.sconto).replace('.', ',') + '%' : '') + '</td><td class="r">' + eur(x.qty * x.prezzo * (1 - (x.sconto || 0) / 100)) + '</td></tr>'; }).join('') + '</table>' +
      '<div class="r">' + (mg ? '' : 'Imponibile ' + eur(d.imponibile) + '<br>IVA 22% ' + eur(d.iva) + '<br>') + '<b style="font-size:14pt">Totale ' + eur(d.totale) + '</b></div>' + (mg ? '<p class="p">Regime del margine - art. 36 D.L. 41/1995 conv. L. 85/1995. IVA non esposta.</p>' : '') + (d.metodo_pagamento ? '<p>Pagamento: ' + esc(PAGT[d.metodo_pagamento]) + ((k.pagamento || {}).scadenza ? ' · scadenza ' + gg(k.pagamento.scadenza) : '') + ((k.pagamento || {}).iban ? '<br>IBAN ' + esc(k.pagamento.iban) : '') + '</p>' : '') +
      '<p class="p">Copia di cortesia, non valida ai fini fiscali. La fattura elettronica originale è nell’area riservata del sito dell’Agenzia delle Entrate.</p></body></html>';
  }
  async function stampa(opz){
    var w = window.open('', '_blank'); if(!w) throw new Error('Il browser ha bloccato la finestra di stampa');
    try { var d = await leggi(opz.sb, opz.id); w.document.write(copia(d)); w.document.close(); w.focus(); w.print(); } catch(e){ w.close(); throw e; }
  }
  // esiti dello SdI delle fatture appena inviate: una volta per apertura della pagina
  async function esiti(sb, docs){
    var cambiati = 0, errore = '';
    for(var i = 0; i < docs.length && i < 30; i++){ try { var r = await chiama(sb, { azione:'esito', id:docs[i].id }); if(r.stato && r.stato !== 'inviata') cambiati++; } catch(e){ errore = e.message; break; } }
    return { cambiati:cambiati, errore:errore };
  }
  window.FatturaInvio = { apri:apri, stampa:stampa, esiti:esiti, file:file, copia:copia };
})();
