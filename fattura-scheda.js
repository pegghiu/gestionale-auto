/* ============================================================
   FATTURA OFFICINA DALLA SCHEDA (Gianluca, 02/01/2027)
   «Chiudi & Fattura» e tasto 📤 della lista schede: prepara la fattura elettronica con le righe della scheda,
   la fa controllare (fattura-nuova.js) e la invia (fattura-invio.js). Finché non è partita la scheda non cambia;
   quando parte, il database mette da solo -F e il numero sulla scheda (trigger fattura_su_scheda).
   Solo divisione OFFICINA: le Ayvens (-L) restano su ProMEK finché la loro serie è spenta.
   ============================================================ */
(function(){
  var r2 = function(n){ n = Number(n) || 0; return Math.round((n + (n >= 0 ? 1e-9 : -1e-9)) * 100) / 100; };
  var eur = function(n){ return (Number(n) || 0).toLocaleString('it-IT', { minimumFractionDigits:2, maximumFractionDigits:2 }) + ' €'; };
  var DA_SCHEDA = { pos:'bancomat', contanti:'contanti', assegno:'assegno', bonifico:'bonifico' };
  var ACCESA = true;       // acceso il 02/01/2027; serve che nel database ci sia il trigger fattura_su_scheda (supabase/fattura-su-scheda.sql)
  function oggi(){ var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function importo(x){ return r2(x.qty * x.prezzo * (1 - (x.sconto || 0) / 100)); }

  // Righe della scheda (le stesse preparate per ProMEK) → righe della fattura, con il totale uguale a quello della scheda.
  // Sconto sul totale e centesimi vanno dentro la riga più grossa, senza riga a parte (Gianluca, 29/12/2026).
  function righe(job){
    var l = [], voluto = r2(job.arrotonda != null ? job.arrotonda : job.totale);
    (job.ricambi || []).concat((job.manodopera || []).map(function(x){ return { descrizione:x.descrizione || 'Manodopera', qty:x.ore, prezzo:x.prezzo, sconto:x.sconto, um:'ORE' }; })).forEach(function(x){
      if(x.iva != null && x.iva !== '' && Number(x.iva) !== 22) throw new Error('IVA ' + x.iva + '% su «' + x.descrizione + '»: per ora si fa solo il 22%');
      var q = Math.round((Number(x.qty) || 0) * 1000) / 1000; if(!(q > 0)) return;
      if(Number(x.prezzo) < 0) throw new Error('riga con prezzo negativo: ' + x.descrizione);
      var y = { descrizione:String(x.descrizione || x.codice || 'Ricambio').trim(), qty:q, prezzo:r2(x.prezzo), sconto:r2(x.sconto) };
      if(x.codice) y.codice = x.codice; if(x.um) y.um = x.um;
      l.push(y);
    });
    if(!l.length || !(voluto > 0)) throw new Error('la scheda non ha righe da fatturare o il totale è zero');
    var imp = r2(l.reduce(function(a, x){ return a + importo(x); }, 0)), giusto = r2(voluto / 1.22), diff = r2(imp - giusto);
    if(job.arrotonda == null && Math.abs(diff) > 0.02 + 0.01 * l.length) throw new Error('le righe fanno ' + eur(imp * 1.22) + ' ma la scheda ' + eur(voluto) + '. Apri la scheda, salvala e riprova');
    if(diff !== 0){
      var g = l.reduce(function(a, x){ return importo(x) > importo(a) ? x : a; }), nuovo = r2(importo(g) - diff);
      if(!(nuovo > 0)) throw new Error('lo sconto supera la riga più grossa');
      g.prezzo = Math.round(nuovo / (g.qty * (1 - (g.sconto || 0) / 100)) * 1e5) / 1e5;
      if(importo(g) !== nuovo) throw new Error('il totale non si riesce a riportare sulle righe');
    }
    return { righe:l, imponibile:giusto, totale:voluto, iva:r2(voluto - giusto) };
  }

  // motivo per cui la scheda non si può fatturare, oppure ''
  function blocco(s){
    if(s.divisione && s.divisione !== 'OFFICINA') return 'Da qui si fatturano solo le schede dell’officina';
    if(s.tipo === 'S') return 'È un preventivo: prima va trasformato in scheda';
    if(s.tipo === 'FF') return 'La scheda è già segnata come fatturata su un altro veicolo (-FF)';
    var doc = String(s.doc_promek || '');
    if(/Fattura/i.test(doc)) return 'La scheda ha già una fattura: ' + doc;
    if(doc && !/\bSF\b/.test(doc)) return 'La scheda ha già un documento con scontrino: ' + doc;
    if(((s.riepilogo_override || {}).pagamenti || []).some(function(p){ return p.sco; })) return 'La scheda ha già scontrini della cassa: con la fattura l’incasso risulterebbe due volte';
    return '';
  }
  function pagamento(s){
    var m = {}; ((s.riepilogo_override || {}).pagamenti || []).forEach(function(p){ if(r2(p.importo) > 0) m[DA_SCHEDA[p.metodo] || '?'] = 1; });
    var k = Object.keys(m); return k.length === 1 && k[0] !== '?' ? k[0] : null;
  }

  // opz = { dopo() } chiamata quando la fattura è partita; altro() quando si chiude senza inviarla
  async function apri(sb, id, opz){
    opz = opz || {};
    if(!ACCESA) throw new Error('dalla scheda non è ancora accesa: per ora falla dalla pagina Fatture, con «Nuova fattura»');
    var u = await sb.rpc('ufficio_completo'); if(u.error || u.data !== true) throw new Error('le fatture le fa solo l’ufficio, con il suo accesso');
    var a = await sb.from('rapportini').select('*').eq('id', id).single(); if(a.error) throw a.error;
    var s = a.data, no = blocco(s); if(no) throw new Error(no);
    var ser = await sb.from('fatture_serie').select('serie,nome,ordine,attiva').order('ordine'); if(ser.error) throw ser.error;
    if(!ser.data.some(function(x){ return x.serie === 'F' && x.attiva; })) throw new Error('la serie officina è spenta');
    var g = await sb.from('documenti').select('id,tipo,numero,numero_base,sdi_stato,fase,contenuto').eq('scheda_id', id).neq('stato', 'annullato'); if(g.error) throw g.error;
    var vecchia = null;
    (g.data || []).forEach(function(d){
      if(d.tipo === 'fattura' && ['non_inviata', 'scartata'].indexOf(d.sdi_stato || 'non_inviata') >= 0) vecchia = d;
      else if(d.sdi_stato === 'in_invio') throw new Error('c’è già una fattura con invio da verificare: guardala nella pagina Fatture, non rifarla');
      else throw new Error('la scheda ha già un documento: ' + d.tipo + ' ' + d.numero);
    });
    var job = await window.PromekUI.prepara(sb, id, 'fattura'), r = righe(job), riga = null, avviso = '';
    if(vecchia){ var t = (vecchia.contenuto || {}).finale; if(t != null && r2(t) !== r.totale) avviso = 'La scheda è cambiata: adesso fa ' + eur(r.totale) + ', questa bozza era stata preparata per ' + eur(t) + '. ' + (vecchia.numero_base > 0 ? 'Correggi le righe.' : 'Premi «Elimina bozza» e rifai la fattura dalla scheda.'); }
    else {
      var chi = s.fattura_a_id || (s.fattura_a_nome ? null : s.cliente_id), c = {};
      if(chi){ var b = await sb.from('clienti').select('*').eq('id', chi).single(); if(b.error) throw b.error; c = b.data; }
      if(!chi) avviso = 'Il cliente non è collegato all’anagrafica: cercalo qui sotto.';
      riga = { scheda_id:id, serie:'F', metodo_pagamento:pagamento(s),
        cliente_nome:String(c.ragione_sociale || [c.cognome, c.nome].filter(Boolean).join(' ') || s.fattura_a_nome || s.cliente_nome || '').trim(), cliente_piva:c.piva, cliente_cf:c.cf, cliente_indirizzo:c.indirizzo, cliente_cap:window.FatturaXml.cap(c.cap), cliente_citta:c.comune, cliente_provincia:c.provincia, cliente_sdi:c.codice_sdi, cliente_pec:c.pec,
        veicolo_targa:s.targa, veicolo_modello:s.modello, veicolo_km:s.km,
        contenuto:{ righe:r.righe, finale:r.totale, scheda_numero:String(s.numero_base || s.numero || '').replace(/-[A-Z]+$/, ''), cliente_id:c.id || null, cliente_tipo:c.tipo || null, cliente_nome1:c.nome || null, cliente_cognome:c.cognome || null } };
    }
    await window.FatturaNuova.apri({ sb:sb, serie:ser.data, id:vecchia && vecchia.id, riga:riga, daScheda:true, avviso:avviso, oggi:oggi(), dopo:function(doc){
      if(!doc){ if(opz.altro) opz.altro(); return; }
      window.FatturaInvio.apri({ sb:sb, id:doc, dopo:function(partita){ if(partita){ if(opz.dopo) opz.dopo(); } else if(opz.altro) opz.altro(); } }).catch(function(e){ if(opz.errore) opz.errore(e); });
    } });
  }
  window.FatturaScheda = { apri:apri, righe:righe, blocco:blocco };
})();
