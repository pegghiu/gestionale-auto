/* ============================================================
   COPIA DI CORTESIA IN PDF E «MANDA FATTURA» (Gianluca, 02/01/2027)
   Il foglio ha le stesse misure della fattura di ProMEK (n. 367 del 31/12/2026). Lo stesso PDF si stampa, si manda per mail
   e per WhatsApp. L'invio usa la strada di «Manda scheda»: wa_allegati + wa_coda (WhatsApp del PC dell'ufficio) e invia-avviso (mail).
   ============================================================ */
(function(){
  var A4 = 841.89, PASSO = 14.17, RIGHE = 23, FINALE = 'COPIA DI CORTESIA NON VALIDA AI FINI FISCALI';
  var PAG = { bonifico:'BONIFICO BANCARIO', bancomat:'CARTA DI PAGAMENTO', contanti:'CONTANTI', assegno:'ASSEGNO', riba:'RICEVUTA BANCARIA', misto:'MISTO' };
  var BANCHE = { '05387':'BPER' };
  var r2 = function(n){ n = Number(n) || 0; return Math.round((n + (n >= 0 ? 1e-9 : -1e-9)) * 100) / 100; };
  function num(n, max){ return (Number(n) || 0).toLocaleString('it-IT', { minimumFractionDigits:2, maximumFractionDigits:max || 2 }); }
  function eur(n){ return num(n) + ' €'; }
  function gg(d){ return String(d || '').slice(0, 10).split('-').reverse().join('/'); }
  function esc(s){ return String(s == null ? '' : s).replace(/[&<>"]/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]; }); }
  // il carattere del PDF ha solo le lettere latine
  function lat(s){ return String(s == null ? '' : s).replace(/[‘’`´]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/…/g, '...').replace(/[^\x20-\x7e\u00a0-\u00ff€]/g, ' ').replace(/\s+/g, ' ').trim(); }
  function numero(d){ return window.FatturaNuova.numero(d.numero_base, d.serie); }
  function margine(d){ return (d.serie === 'NC' ? d.rif_serie : d.serie) === 'C'; }

  // vei = { telaio, immatricolazione, revisione } se si sanno
  // alt = { titolo, numero, note, causale } per un documento che non è una fattura (copia A4 dello scontrino: prezzi IVA compresa)
  function disegna(jsPDF, d, logo, vei, alt){
    vei = vei || {};
    var p = new jsPDF({ unit:'pt', format:'a4', compress:true }), k = d.contenuto || {}, kp = k.pagamento || {}, nc = d.tipo_doc === 'TD04', mg = margine(d), pagine, l = [];
    function f(s, b){ p.setFont('helvetica', b ? 'bold' : 'normal'); p.setFontSize(s); }
    function t(x, y, s, al){ p.text(lat(s), x, A4 - y, al ? { align:al } : undefined); }
    function linea(a, b, c, e){ p.line(a, A4 - b, c, A4 - e); }
    function box(x, y, w, h, st){ p.rect(x, A4 - y, w, h, st || 'S'); }
    function grigio(){ p.setFillColor(245, 245, 245); } function verde(){ p.setFillColor(234, 246, 226); }
    function corto(s, w){ s = lat(s); if(p.getTextWidth(s) <= w) return s; while(s && p.getTextWidth(s + '...') > w) s = s.slice(0, -1); return s.trim() + '...'; }

    // righe: le descrizioni lunghe vanno a capo
    f(8);
    (k.righe || []).forEach(function(x){
      var v = p.splitTextToSize(lat(x.descrizione), x.testo ? 415 : 216);
      v.forEach(function(s, i){ l.push(i || x.testo ? { de:s } : { co:x.codice || (x.um === 'ORE' ? 'MAN' : ''), de:s, q:num(x.qty, 3), pr:num(x.prezzo, 5), sc:x.sconto ? num(x.sconto) + '%' : '', im:num(x.importo != null && alt ? x.importo : r2(x.qty * x.prezzo * (1 - (x.sconto || 0) / 100))), iv:mg ? 'N5' : '22%' }); });
    });
    l.push({ de:FINALE, b:true });
    pagine = Math.ceil(l.length / RIGHE);

    for(var pg = 0; pg < pagine; pg++){
      if(pg) p.addPage();
      var ultima = pg === pagine - 1;
      p.setLineWidth(0.57); p.setDrawColor(170, 170, 170); p.setTextColor(0, 0, 0);
      if(logo) p.addImage(logo, 'JPEG', 28.35, A4 - 728.5 - 85.04, 538.58, 85.04, 'testa');
      // testata
      grigio(); box(28.35, 711.5, 269.29, 19.84, 'F'); box(28.35, 632.13, 79.37, 19.84, 'F');
      [[28.35, 691.65, 297.64], [28.35, 671.81, 297.64], [28.35, 651.97, 297.64], [28.35, 632.13, 297.64]].forEach(function(x){ linea(x[0], x[1], x[2], x[1]); });
      [[136.06, 711.5], [232.44, 711.5], [158.74, 691.65], [130.39, 651.97], [238.11, 651.97], [107.72, 632.13], [249.45, 632.13]].forEach(function(x){ linea(x[0], x[1], x[0], x[1] - 19.84); });
      linea(297.64, 711.5, 297.64, 612.28);
      f(8, true); t(34.02, 699.18, alt ? alt.titolo : nc ? 'NOTA DI CREDITO' : 'FATTURA'); t(150.24, 699.18, alt ? alt.numero : numero(d)); t(252.28, 699.18, gg(d.data)); t(59.53, 619.8, d.veicolo_targa);
      f(6); [[140.57, 699.78, 'N.'], [236.95, 699.78, 'DEL'], [32.85, 679.93, 'PARTITA IVA'], [163.25, 679.93, 'COD. FISC.'], [32.85, 660.09, 'MODELLO'], [32.85, 640.25, 'DATA IMM.'], [134.9, 640.25, 'ULTIMA REV.'], [242.62, 640.25, 'KM'], [32.85, 620.4, 'TARGA'], [112.22, 620.4, 'TELAIO'], [253.95, 620.4, 'PAG']].forEach(function(x){ t(x[0], x[1], x[2]); });
      f(8); var pi = lat(d.cliente_piva).toUpperCase().replace(/[\s.]/g, ''); t(76.54, 679.33, /^\d{11}$/.test(pi) ? 'IT' + pi : pi); t(201.26, 679.33, d.cliente_cf); t(68.03, 659.49, corto(d.veicolo_modello, 226));
      t(72.11, 639.65, vei.immatricolazione); t(179.83, 639.65, vei.revisione); t(257.95, 639.65, d.veicolo_km); t(138.9, 619.8, vei.telaio || (k.vendita || {}).telaio); t(267.98, 619.8, (pg + 1) + ' di ' + pagine);
      f(9, true); p.splitTextToSize(lat(d.cliente_nome), 240).slice(0, 3).forEach(function(s, i){ t(317.48, 677.62 - i * 10.5, s); });
      f(9); t(317.48, 637.8, d.cliente_indirizzo); t(317.48, 627.3, [window.FatturaXml ? window.FatturaXml.cap(d.cliente_cap) : d.cliente_cap, d.cliente_citta, d.cliente_provincia && '(' + d.cliente_provincia + ')', (!alt || d.cliente_citta) && 'IT'].filter(Boolean).join(' '));
      box(28.35, 711.5, 538.58, 99.78);
      // righe
      box(28.35, 606.61, 538.58, 360); linea(28.35, 589.61, 566.93, 589.61);
      [113.39, 337.32, 379.84, 436.54, 481.89, 538.58].forEach(function(x){ linea(x, 606.61, x, 246.61); });
      f(6); [[70.87, 'CODICE'], [225.35, 'DESCRIZIONE'], [358.58, 'Q.TA'], [408.19, 'PREZZO'], [459.22, 'SCONTO'], [510.24, 'IMPORTO'], [552.75, 'IVA']].forEach(function(x){ t(x[0], 596.31, x[1], 'center'); });
      l.slice(pg * RIGHE, (pg + 1) * RIGHE).forEach(function(x, i){
        var y = 577.29 - i * PASSO; f(8, x.b); t(116.22, y, x.de); if(x.im == null) return;
        t(31.18, y, corto(x.co, 80)); t(358.58, y, x.q, 'center'); t(433.7, y, x.pr, 'right'); t(479.05, y, x.sc, 'right'); t(535.75, y, x.im, 'right'); t(552.75, y, x.iv, 'center');
      });
      // piede
      verde(); box(487.56, 68.03, 79.37, 25.51, 'F');
      f(5); [[31.18, 230.94, 'NOTE'], [31.18, 208.26, "BANCA D'APPOGGIO"], [249.45, 208.26, 'MODALITÀ DI PAGAMENTO'], [447.87, 208.26, 'IBAN'], [31.18, 185.59, 'CAUSALE'], [342.99, 185.59, 'PEC'], [447.87, 185.59, 'SDI'], [31.18, 162.91, 'IMPONIBILE'], [102.05, 162.91, 'ALIQUOTA IVA'], [357.17, 162.91, 'IMPOSTA'], [428.03, 162.91, 'TOTALE IMPONIBILE'], [428.03, 137.4, 'TOTALE IMPOSTA'], [428.03, 111.89, 'TOTALE DOCUMENTO'], [286.3, 86.37, "RITENUTA D'ACCONTO APPLICATA"], [428.03, 86.37, "RITENUTA D'ACCONTO"], [286.3, 60.86, 'BOLLO'], [371.34, 60.86, 'VALORE BOLLO'], [428.03, 60.86, 'ARROTONDAMENTO'], [490.39, 60.86, 'NETTO A PAGARE']].forEach(function(x){ t(x[0], x[1], x[2]); });
      f(8); box(286.3, 55.28, 8.5, 8.5); t(299.06, 48.62, 'addebita bollo');
      if(ultima){
        var iban = nc ? '' : String(kp.iban || '').toUpperCase().replace(/\s/g, ''), note = [!nc && kp.scadenza && kp.scadenza !== d.data && 'Scadenza pagamento ' + gg(kp.scadenza), k.scheda_numero && 'Scheda di lavoro ' + k.scheda_numero].filter(Boolean).join(' - ');
        if(alt) note = alt.note;
        f(7); t(31.18, 220.5, note); t(31.18, 194.91, iban ? BANCHE[iban.slice(5, 10)] || '' : kp.abi ? 'ABI ' + kp.abi + ' CAB ' + (kp.cab || '') : ''); t(249.45, 194.91, nc ? '' : PAG[d.metodo_pagamento]); t(447.87, 194.91, iban);
        t(31.18, 173.65, alt ? alt.causale : nc ? 'STORNO FATTURA N. ' + d.rif_numero + ' DEL ' + gg(d.rif_data) : mg ? 'REGIME DEL MARGINE - ART. 36 D.L. 41/1995' : ''); t(342.99, 173.65, corto(d.cliente_pec, 99)); t(447.87, 173.65, d.cliente_sdi);
        f(8); t(31.18, 150.67, eur(d.imponibile)); t(102.05, 150.67, mg ? 'Regime del margine, IVA non esposta (N5)' : 'Aliquota 22%'); t(357.17, 150.67, eur(d.iva));
        t(563.1, 147.84, eur(d.imponibile), 'right'); t(563.1, 122.32, eur(d.iva), 'right'); t(563.1, 96.81, eur(d.totale), 'right'); t(371.34, 48.62, '0,00 €'); t(484.72, 48.62, '0,00 €', 'right');
        f(9, true); t(563.1, 48.32, eur(d.totale), 'right');
      } else { f(8, true); t(563.1, 48.32, 'SEGUE', 'right'); }
      box(28.35, 238.11, 538.58, 195.59);
      [[246.61, 215.43, 192.76], [445.04, 215.43, 170.08], [340.16, 192.76, 170.08], [283.46, 93.54, 42.52], [368.5, 68.03, 42.52], [487.56, 68.03, 42.52], [425.2, 170.08, 42.52]].forEach(function(x){ linea(x[0], x[1], x[0], x[2]); });
      [[28.35, 215.43], [28.35, 192.76], [28.35, 170.08], [425.2, 144.57], [425.2, 119.06], [28.35, 93.54], [283.46, 68.03]].forEach(function(x){ linea(x[0], x[1], 566.93, x[1]); });
    }
    return p;
  }

  var _lib = null, _logo = null;
  function libreria(){
    if(window.jspdf) return Promise.resolve();
    return _lib || (_lib = new Promise(function(ok, ko){ var s = document.createElement('script'); s.src = 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js'; s.onload = function(){ ok(); }; s.onerror = function(){ _lib = null; ko(new Error('libreria PDF non raggiungibile')); }; document.head.appendChild(s); }));
  }
  async function intestazione(){
    if(_logo) return _logo;
    var r = await fetch('intestazione-fattura.jpg'); if(!r.ok) throw new Error('intestazione non trovata');
    var b = await r.blob(); return _logo = await new Promise(function(ok, ko){ var x = new FileReader(); x.onload = function(){ ok(x.result); }; x.onerror = ko; x.readAsDataURL(b); });
  }
  async function crea(sb, id){
    var a = await sb.from('documenti').select('*').eq('id', id).single(); if(a.error) throw new Error('Fattura non letta: ' + a.error.message);
    var d = a.data, vei = {}; if(!(d.numero_base > 0)) throw new Error('È ancora una bozza: prima va inviata');
    if(d.veicolo_targa) try { var v = await sb.from('veicoli_anagrafica').select('telaio,data_immatricolazione,data_revisione').eq('targa', d.veicolo_targa).limit(1), x = v.data && v.data[0]; if(x) vei = { telaio:x.telaio, immatricolazione:gg(x.data_immatricolazione), revisione:gg(x.data_revisione) }; } catch(e){}
    await libreria();
    var pdf = disegna(window.jspdf.jsPDF, d, await intestazione(), vei), nome = ((d.tipo_doc === 'TD04' ? 'Nota di credito ' : 'Fattura ') + numero(d) + ' del ' + gg(d.data).replace(/\//g, '-')).replace(/[^A-Za-z0-9 ._-]/g, '').slice(0, 76) + '.pdf';
    pdf.setProperties({ title:nome.replace(/\.pdf$/, '') });
    return { d:d, pdf:pdf, nome:nome };
  }
  async function apri(opz){
    var w = window.open('', '_blank'); if(!w) throw new Error('Il browser ha bloccato la finestra di stampa');
    try { var c = await crea(opz.sb, opz.id); w.location = URL.createObjectURL(c.pdf.output('blob')); } catch(e){ w.close(); throw e; }
  }

  // ── Manda fattura ──────────────────────────────────────────
  // stesse regole di scheda.html: cellulare italiano → cifre con 39, '' se non è un cellulare
  function cell(raw, soloDieci){
    var n = String(raw == null ? '' : raw).trim().replace(/[.,]0+$/, '').replace(/[^\d+]/g, '');
    if(/^(\+|00)/.test(n)){ n = n.replace(/^(\+|00)/, ''); return /^\d{9,15}$/.test(n) ? n : ''; }
    if(/^393\d{9}$/.test(n)) return n;
    return (soloDieci ? /^3\d{9}$/ : /^3\d{8,9}$/).test(n) ? '39' + n : '';
  }
  function mailOk(v){ return /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(String(v || '').trim()); }
  // opz.copia = documento già pronto { d, pdf, nome, contatti, testi }: lo usa scontrino-pdf.js
  async function manda(opz){
    var sb = opz.sb, c = opz.copia || await crea(sb, opz.id), d = c.d, k = d.contenuto || {}, cl = c.contatti || null, allegato = null, nc = d.tipo_doc === 'TD04';
    var T = c.testi || { titolo:(nc ? 'nota di credito ' : 'fattura ') + numero(d), oggetto:(nc ? 'Nota di credito n. ' : 'Fattura n. ') + numero(d) + ' del ' + gg(d.data), coda:(nc ? 'Nota di credito ' : 'Fattura ') + numero(d),
      corpo:'copia di cortesia della ' + (nc ? 'nota di credito' : 'fattura') + ' n. ' + numero(d) + ' del ' + gg(d.data), nota:'L’originale elettronico è stato trasmesso all’Agenzia delle Entrate.' };
    if(!cl) try {
      var q = sb.from('clienti').select('cellulare,telefono,email'), chi = k.cliente_id ? ['id', k.cliente_id] : d.cliente_piva ? ['piva', d.cliente_piva] : d.cliente_cf ? ['cf', d.cliente_cf] : null;
      if(chi){ var r = await q.eq(chi[0], chi[1]).limit(1); cl = r.data && r.data[0]; }
    } catch(e){}
    cl = cl || {};
    var ora = new Date().getHours(), num1 = cell(cl.cellulare) || cell(cl.telefono, true);
    var testo = (ora < 13 ? 'Buongiorno' : ora < 18 ? 'Buon pomeriggio' : 'Buonasera') + ', in allegato trova la ' + T.corpo + ' di ' + eur(d.totale) + (d.veicolo_targa ? ', veicolo targa ' + d.veicolo_targa : '') + '.\n\n' + T.nota + '\n\nPaghera Auto';
    var v = document.getElementById('fmOver'); if(v) v.remove();
    var o = document.createElement('div'); o.id = 'fmOver'; o.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:940;display:flex;align-items:center;justify-content:center;padding:16px;overflow:auto';
    var B = 'font:600 15px Helvetica Neue,Arial,sans-serif;padding:10px 16px;border-radius:6px;min-height:44px;cursor:pointer;', I = 'display:block;width:100%;box-sizing:border-box;margin-top:4px;font:15px Helvetica Neue,Arial,sans-serif;padding:9px 10px;border:1px solid #C4C0B8;border-radius:6px;color:#1A1A1A', L = 'font-size:13px;font-weight:600;color:#706C65';
    o.innerHTML = '<div role="dialog" aria-modal="true" aria-label="Manda ' + esc(T.titolo) + '" style="background:#FFF;border-radius:10px;padding:20px;width:min(520px,100%);font:15px/1.45 Helvetica Neue,Arial,sans-serif;display:flex;flex-direction:column;gap:12px"><b style="font-size:18px">Manda ' + esc(T.titolo) + '</b><div>' + esc(d.cliente_nome) + ' · <b>' + eur(d.totale) + '</b><br><button type="button" id="fmVedi" style="font:inherit;font-weight:700;background:none;border:0;padding:4px 0;color:#1A4FAA;text-decoration:underline;cursor:pointer">Guarda il PDF</button></div>' +
      '<label style="' + L + '">Mail<input id="fmMail" type="email" style="' + I + '" value="' + esc(mailOk(cl.email) ? String(cl.email).trim() : '') + '"></label><label style="' + L + '">Cellulare (WhatsApp)<input id="fmCell" inputmode="tel" style="' + I + '" value="' + (num1 ? '+' + num1.slice(0, 2) + ' ' + num1.slice(2) : '') + '"></label>' +
      '<label style="' + L + '">Messaggio<textarea id="fmTesto" rows="7" maxlength="1500" style="' + I + ';resize:vertical">' + esc(testo) + '</textarea></label><div style="font-size:13px;color:#706C65">La mail parte da officina.paghera@gmail.com. Il WhatsApp parte dal PC dell’ufficio, con il numero dell’officina.</div><div id="fmMsg" role="status"></div>' +
      '<div style="display:flex;gap:10px;flex-wrap:wrap"><button type="button" id="fmX" style="' + B + 'background:#FFF;border:1px solid #C4C0B8;margin-right:auto">Chiudi</button><button type="button" id="fmM" style="' + B + 'background:#E85A00;border:1px solid #E85A00;color:#FFF">Manda per mail</button><button type="button" id="fmW" style="' + B + 'background:#1F7A35;border:1px solid #1F7A35;color:#FFF">Manda per WhatsApp</button></div></div>';
    document.body.appendChild(o);
    var $ = function(i){ return o.querySelector('#' + i); }, msg = function(t, ok){ $('fmMsg').textContent = t; $('fmMsg').style.color = ok ? '#1F7A35' : '#8C1D1D'; };
    $('fmX').onclick = function(){ o.remove(); };
    $('fmVedi').onclick = function(){ window.open(URL.createObjectURL(c.pdf.output('blob')), '_blank'); };
    async function invia(b, fai){
      var t = $('fmTesto').value.trim(); if(!t){ msg('Il messaggio è vuoto.'); return; }
      $('fmM').disabled = $('fmW').disabled = true; msg('Invio in corso…', true);
      try {
        if(!allegato){
          var id = crypto.randomUUID(), b64 = c.pdf.output('datauristring').split(',').pop(), a = await sb.from('wa_allegati').insert({ id:id, nome:c.nome, dati:b64 });
          if(a.error) throw new Error('PDF non caricato: ' + a.error.message);
          allegato = id;
        }
        msg(await fai(t), true); b.style.display = 'none'; $(b.id === 'fmM' ? 'fmW' : 'fmM').disabled = false;      // un invio solo per canale; l'altro resta disponibile
      } catch(e){ msg(e.message || String(e)); $('fmM').disabled = $('fmW').disabled = false; }
    }
    $('fmM').onclick = function(){
      var m = $('fmMail').value.trim(); if(!mailOk(m)){ msg('Scrivi una mail valida.'); $('fmMail').focus(); return; }
      invia(this, async function(t){
        var r = await sb.functions.invoke('invia-avviso', { body:{ canale:'mail', tipo:'scheda', email:m, oggetto:T.oggetto + ' - Paghera Auto', testo:t, allegato_id:allegato } });
        if(r.error || !r.data || !r.data.ok) throw new Error('Mail non partita: ' + (r.data && r.data.errore || r.error && r.error.message || 'nessuna risposta'));
        return r.data.senza_allegato ? 'Mail partita a ' + m + ' ma SENZA il PDF.' : 'Mail inviata a ' + m + ' con il PDF.';
      });
    };
    $('fmW').onclick = function(){
      var n = cell($('fmCell').value); if(!n){ msg('Scrivi un cellulare valido.'); $('fmCell').focus(); return; }
      invia(this, async function(t){
        var r = await sb.from('wa_coda').insert({ tipo:'scheda', scheda_numero:T.coda, targa:d.veicolo_targa || null, cliente:d.cliente_nome || null, numero:n, testo:t, allegato_id:allegato });
        if(r.error) throw new Error('WhatsApp non messo in coda: ' + r.error.message);
        return 'WhatsApp in coda con il PDF: parte dal PC dell’ufficio.';
      });
    };
    $('fmX').focus();
  }
  window.FatturaPdf = { disegna:disegna, apri:apri, manda:manda, libreria:libreria, lat:lat, intestazione:intestazione };
})();
