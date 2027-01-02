/* ============================================================
   COPIA DELLO SCONTRINO IN PDF, «MANDA UNA COPIA» E STAMPA A4 CON LA GRAFICA DELLA FATTURA (Gianluca, 02/01/2027)
   Stessa finestra di «Manda fattura» (FatturaPdf.manda): mail da officina.paghera@gmail.com o WhatsApp del PC dell'ufficio.
   Non passa dalla cassa e non è un documento fiscale. Serve fattura-pdf.js.
   ============================================================ */
(function(){
  var S = window.ScontrinoUI, W = 226.77, M = 12, _logo = null;      // foglio largo 80 mm, alto quanto serve
  var PAG = { carta:'Pagamento elettronico', contanti:'Pagamento contante', assegno:'Pagamento contante (assegno)', bonifico:'Pagamento elettronico (bonifico)' };
  async function logo(){
    if(_logo) return _logo;
    var r = await fetch('logo-paghera.jpg'); if(!r.ok) throw new Error('logo non trovato');
    var b = await r.blob(); return _logo = await new Promise(function(ok, ko){ var x = new FileReader(); x.onload = function(){ ok(x.result); }; x.onerror = ko; x.readAsDataURL(b); });
  }
  function disegna(jsPDF, d, img, scheda){
    var lat = window.FatturaPdf.lat, k = d.contenuto, num = S.num;
    function giro(p){
      var y = M;
      function f(s, b){ p.setFont('courier', b ? 'bold' : 'normal'); p.setFontSize(s); }
      function c(t, s, b){ f(s || 8, b); p.splitTextToSize(lat(t), W - 2 * M).forEach(function(x){ y += (s || 8) * 1.3; p.text(x, W / 2, y, { align:'center' }); }); }
      function r(a, b, s, g, dx){ s = s || 8; f(s, g); b = b || ''; var largo = W - 2 * M - (dx || 0) - (b ? p.getTextWidth(b) + 8 : 0);
        p.splitTextToSize(lat(a), largo).forEach(function(x, i){ y += s * 1.3; p.text(x, M + (dx || 0), y); if(!i && b) p.text(b, W - M, y, { align:'right' }); }); }
      p.addImage(img, 'JPEG', (W - 128) / 2, y, 128, 40); y += 44;
      c('PAGHERA AUTO SRL', 9, true); c('Via Medole 81'); c('46043 Castiglione delle Stiviere (MN)'); c('P.IVA 02630620207');
      y += 7; var su = y; c('COPIA', 9, true); c('non valida ai fini fiscali', 8, true); y += 5; p.setLineWidth(0.7); p.rect(M, su, W - 2 * M, y - su);
      y += 7; c('DOCUMENTO COMMERCIALE', 8, true); c('di vendita o prestazione'); y += 6;
      (k.testa || []).forEach(function(t){ r(t); }); y += 6;
      k.righe.forEach(function(x){ if(x.qty !== 1) r(num(x.qty, 3) + ' x ' + num(x.prezzo), '', 8, false, 18); r(x.descrizione, '22%  ' + num(x.importo)); });
      (k.acconti || []).forEach(function(a){ r(a.descrizione, '-' + num(a.importo)); });
      if(k.sconto > 0){ y += 4; r('SUBTOTALE', num(Number(k.totale) + Number(k.sconto))); r('SCONTO', '-' + num(k.sconto)); }
      y += 6; r('TOTALE COMPLESSIVO', num(k.totale), 10, true); r('di cui IVA', num(k.iva)); y += 6;
      Object.keys(PAG).forEach(function(m){ if(k.pag[m] > 0) r(PAG[m], num(k.pag[m])); });
      y += 6; c(S.gg(d.data) + ' ' + String(d.ora || '').slice(0, 5)); c('DOCUMENTO N. ' + d.numero_scontrino_fiscale);
      if(scheda){ y += 4; c('Scheda ' + scheda); }
      return y + M;
    }
    var h = giro(new jsPDF({ unit:'pt', format:[W, 2000] })), p = new jsPDF({ unit:'pt', format:[W, Math.max(h, W + 1)], compress:true });
    giro(p); return p;
  }
  async function manda(sb, d){
    if(d.stato !== 'emesso' || !d.numero_scontrino_fiscale) throw new Error('Si manda solo uno scontrino valido.');
    var s = null, cl = null;
    try {                                                     // contatti dalla scheda: se non ci sono si scrivono a mano
      if(d.scheda_id){ var a = await sb.from('rapportini').select('numero,cliente_id,cliente_tel').eq('id', d.scheda_id).limit(1); s = a.data && a.data[0]; }
      if(s && s.cliente_id){ var b = await sb.from('clienti').select('cellulare,telefono,email').eq('id', s.cliente_id).limit(1); cl = b.data && b.data[0]; }
    } catch(e){}
    cl = cl || {};
    await window.FatturaPdf.libreria();
    var n = d.numero_scontrino_fiscale, del = S.gg(d.data), pdf = disegna(window.jspdf.jsPDF, d, await logo(), s && s.numero);
    pdf.setProperties({ title:'Copia scontrino ' + n });
    return window.FatturaPdf.manda({ sb:sb, copia:{ d:d, pdf:pdf, nome:'Copia scontrino ' + n + ' del ' + del.replace(/\//g, '-') + '.pdf',
      contatti:{ cellulare:cl.cellulare, telefono:cl.telefono || (s && s.cliente_tel), email:cl.email },
      testi:{ titolo:'copia scontrino ' + n, oggetto:'Copia scontrino n. ' + n + ' del ' + del, coda:'Scontrino ' + n,
        corpo:'copia dello scontrino n. ' + n + ' del ' + del, nota:'La copia non è valida ai fini fiscali.' } } });
  }
  // ── Stampa A4 con la grafica della fattura ─────────────────
  // I prezzi dello scontrino sono IVA compresa: resta scritto nella causale. Il titolo è «COPIA SCONTRINO», mai fattura.
  function disegnaA4(jsPDF, d, testata, vei, cl, scheda){
    var k = d.contenuto, righe = k.righe.map(function(x){ return { descrizione:x.descrizione, qty:x.qty, prezzo:x.prezzo, importo:x.importo }; }), modi = Object.keys(S.MODI).filter(function(m){ return k.pag[m] > 0; }), a = d.annullo || {};
    (k.acconti || []).forEach(function(x){ righe.push({ descrizione:x.descrizione, qty:1, prezzo:-x.importo, importo:-x.importo }); });
    if(k.sconto > 0) righe.push({ descrizione:'SCONTO', qty:1, prezzo:-k.sconto, importo:-k.sconto });
    if(d.stato === 'annullato') righe.push({ testo:true, descrizione:'SCONTRINO ANNULLATO' + (a.numero ? ' CON DOCUMENTO N. ' + a.numero + (a.data ? ' DEL ' + S.gg(a.data) : '') : '') });
    var doc = Object.assign({}, d, { tipo_doc:'', serie:'', contenuto:{ righe:righe }, cliente_piva:cl.piva, cliente_cf:cl.cf, cliente_indirizzo:cl.indirizzo, cliente_cap:cl.cap ? String(cl.cap).trim().replace(/\.0$/, '').padStart(5, '0') : '', cliente_citta:cl.comune, cliente_provincia:cl.provincia, cliente_pec:'', cliente_sdi:'' });
    return window.FatturaPdf.disegna(jsPDF, doc, testata, vei, { titolo:'COPIA SCONTRINO', numero:d.numero_scontrino_fiscale, causale:'DOCUMENTO COMMERCIALE DI VENDITA O PRESTAZIONE - PREZZI IVA COMPRESA',
      note:[scheda && 'Scheda di lavoro ' + scheda, d.fase === 'acconto' && 'Acconto', d.fase === 'saldo' && 'Saldo', modi.length > 1 && modi.map(function(m){ return S.MODI[m] + ' ' + S.num(k.pag[m]) + ' €'; }).join(' + ')].filter(Boolean).join(' - ') });
  }
  async function stampaA4(sb, d){
    var w = window.open('', '_blank'); if(!w) throw new Error('Il browser ha bloccato la finestra di stampa');
    try {
      var s = null, cl = {}, vei = {}, pari = function(x){ return String(x || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); };
      try {
        if(d.scheda_id){ var a = await sb.from('rapportini').select('numero,cliente_id').eq('id', d.scheda_id).limit(1); s = a.data && a.data[0]; }
        if(s && s.cliente_id){ var b = await sb.from('clienti').select('ragione_sociale,piva,cf,indirizzo,cap,comune,provincia').eq('id', s.cliente_id).limit(1), c = b.data && b.data[0];
          if(c && pari(c.ragione_sociale) === pari(d.cliente_nome)) cl = c; }       // se dopo è cambiato il cliente della scheda si stampa solo il nome dello scontrino
        if(d.veicolo_targa){ var v = await sb.from('veicoli_anagrafica').select('telaio,data_immatricolazione,data_revisione').eq('targa', d.veicolo_targa).limit(1), x = v.data && v.data[0];
          if(x) vei = { telaio:x.telaio, immatricolazione:S.gg(x.data_immatricolazione), revisione:S.gg(x.data_revisione) }; }
      } catch(e){}
      await window.FatturaPdf.libreria();
      var pdf = disegnaA4(window.jspdf.jsPDF, d, await window.FatturaPdf.intestazione(), vei, cl, s && s.numero);
      pdf.setProperties({ title:'Copia scontrino ' + d.numero_scontrino_fiscale });
      w.location = URL.createObjectURL(pdf.output('blob'));
    } catch(e){ w.close(); throw e; }
  }
  window.ScontrinoPdf = { disegnaA4:disegnaA4, stampaA4:stampaA4, disegna:disegna, manda:manda };
})();
