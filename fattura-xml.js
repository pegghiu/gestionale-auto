/* ============================================================
   FATTURA ELETTRONICA — file XML (FatturaPA FPR12) da caricare su Aruba
   con «Carica fatture». SPENTO (31/12/2026): nessuna pagina lo usa ancora.
   Non assegna numeri, non scrive nel database e non invia niente:
   FatturaXml.genera(job, cliente, dati) → { xml, nomeFile, errori, avvisi, ... }
     job     = PromekUI.prepara(...)  (stesse righe che vanno su ProMEK)
     cliente = riga della tabella clienti
     dati    = { trasmittente (se non è Aruba), numero, data:'AAAA-MM-GG', progressivo, veicolo:{modello,targa,km}, pagamento, iban }
   Nota di credito: dati.nota = { numero, data } della fattura da stornare (TD04, importi positivi).
   Con errori l'xml è null: meglio nessun file che uno scartato dallo SdI.
   Solo clienti italiani. IVA 22%, oppure job.margine = vendita a margine (serie -C): IVA non esposta,
   natura N5, art. 36 D.L. 41/1995 (come in ProMEK, schermate di Gianluca del 31/12/2026).
   Riga con testo:true = solo descrizione, senza prezzo. Pubblica amministrazione esclusa.
   ============================================================ */
(function(radice){
  var IVA = 22;
  var MARGINE = { natura:'N5', norma:'Regime del margine - art. 36 D.L. 41/1995 conv. L. 85/1995' };
  var TRASMITTENTE = '01879020517';   // Aruba PEC: lo chiede la guida di «Carica fatture»
  var AZIENDA = { piva:'02630620207', nome:'PAGHERA AUTO S.R.L.', regime:'RF01', rea:'267899', indirizzo:'VIA MEDOLE 81', cap:'46043', comune:'CASTIGLIONE DELLE STIVIERE', provincia:'MN' };
  var PAGAMENTI = { contanti:'MP01', assegno:'MP02', bonifico:'MP05', carta:'MP08', pos:'MP08', riba:'MP12' };
  // una fattura a margine non parla di IVA, una con IVA non cita il margine (blocco chiesto da Gianluca, 02/01/2027)
  var PAROLE_MARGINE = /regime\s+(speciale\s+)?del\s+margine|\bart\.?\s*36\b|\b41\s*\/\s*(19)?95\b|iva\s+non\s+esposta/i, PAROLE_IVA = /iva\s+esposta|\+\s*iva\b|\biva\s*(al\s*)?22/i;
  function ibanOk(x){
    x = String(x || '').toUpperCase().replace(/\s/g, ''); if(!/^IT\d{2}[A-Z]\d{10}[0-9A-Z]{12}$/.test(x)) return false;
    var n = (x.slice(4) + x.slice(0, 4)).replace(/[A-Z]/g, function(c){ return c.charCodeAt(0) - 55; }), r = 0;
    for(var i = 0; i < n.length; i++) r = (r * 10 + +n[i]) % 97;
    return r === 1;
  }

  var r2 = function(n){ n = Number(n) || 0; return Math.round((n + (n >= 0 ? 1e-9 : -1e-9)) * 100) / 100; };
  var f2 = function(n){ return r2(n).toFixed(2); };
  // prezzi e quantità: da 2 a 8 decimali, senza zeri inutili
  function dec(n){ var t = (Number(n) || 0).toFixed(8).replace(/0+$/, ''), d = t.split('.')[1] || ''; return d.length < 2 ? Number(t).toFixed(2) : t; }
  // lo schema accetta solo caratteri latini
  function testo(s, max){
    return String(s == null ? '' : s).replace(/[‘’`´]/g, "'").replace(/[“”«»]/g, '"').replace(/[–—]/g, '-').replace(/€/g, 'EUR')
      .replace(/[^\x20-\x7e\u00a0-\u00ff]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();
  }
  function esc(s){ return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;'); }
  function t(nome, v){ return v === '' || v == null ? '' : '<' + nome + '>' + esc(String(v)) + '</' + nome + '>'; }
  function g(nome, dentro){ return '<' + nome + '>' + dentro + '</' + nome + '>'; }

  function pivaOk(p){
    if(!/^\d{11}$/.test(p) || /^0+$/.test(p)) return false;
    for(var i = 0, s = 0; i < 10; i++){ var n = +p[i]; if(i % 2){ n *= 2; if(n > 9) n -= 9; } s += n; }
    return (10 - s % 10) % 10 === +p[10];
  }
  function cfOk(c){
    if(/^\d{11}$/.test(c)) return pivaOk(c);
    if(!/^[A-Z]{6}[0-9LMNPQRSTUV]{2}[A-EHLMPRST][0-9LMNPQRSTUV]{2}[A-Z][0-9LMNPQRSTUV]{3}[A-Z]$/.test(c)) return false;
    var disp = [1,0,5,7,9,13,15,17,19,21,2,4,18,20,11,3,6,8,12,14,16,10,22,25,24,23], s = 0;
    for(var i = 0; i < 15; i++){ var k = c.charCodeAt(i), v = k < 58 ? k - 48 : k - 65; s += i % 2 ? v : disp[v]; }
    return String.fromCharCode(65 + s % 26) === c[15];
  }
  // l'anagrafica importata da ProMEK ha i CAP come "46043.0" (e senza lo zero iniziale)
  function cap(v){ var x = String(v == null ? '' : v).trim().replace(/\.0$/, ''); return /^\d{3,5}$/.test(x) ? ('0000' + x).slice(-5) : ''; }

  function intestatario(c, errori, avvisi){
    if(!c){ errori.push('La scheda non è collegata a un cliente in anagrafica'); return null; }
    var piva = String(c.piva || '').toUpperCase().replace(/[\s.]/g, '').replace(/^IT(?=\d{11}$)/, ''), cf = String(c.cf || '').toUpperCase().replace(/\s/g, '');
    var azienda = c.tipo === 'b2b' || !!piva;
    if(piva && !pivaOk(piva)) errori.push('Partita IVA del cliente non valida: ' + piva);
    if(cf && !cfOk(cf)) errori.push('Codice fiscale del cliente non valido: ' + cf);
    if(!piva && !cf) errori.push('Al cliente manca ' + (azienda ? 'la partita IVA' : 'il codice fiscale'));
    var nome = testo(c.nome, 60), cognome = testo(c.cognome, 60), rag = testo(c.ragione_sociale, 80);
    var persona = !azienda && nome && cognome;
    if(!persona && !rag) errori.push('Al cliente manca il nome');
    var via = testo(c.indirizzo, 60), comune = testo(c.comune, 60), prov = String(c.provincia || '').trim().toUpperCase(), cp = cap(c.cap);
    if(prov === 'EE') errori.push('Cliente estero: questa fattura va fatta a mano');
    if(!via) errori.push('Al cliente manca l’indirizzo');
    if(!cp) errori.push('CAP del cliente mancante o sbagliato');
    if(!comune) errori.push('Al cliente manca il comune');
    if(!/^[A-Z]{2}$/.test(prov)){ prov = ''; avvisi.push('Provincia del cliente mancante'); }
    var sdi = String(c.codice_sdi || '').trim().toUpperCase(), pec = testo(c.pec, 256);
    if(/^[A-Z0-9]{6}$/.test(sdi)) errori.push('Pubblica amministrazione: questa fattura va fatta a mano');
    else if(sdi && !/^[A-Z0-9]{7}$/.test(sdi)) errori.push('Codice destinatario non valido: ' + sdi);
    if(!sdi) sdi = '0000000';
    if(sdi !== '0000000') pec = '';
    if(azienda && sdi === '0000000' && !pec) avvisi.push('Azienda senza codice destinatario né PEC: se non l’ha registrato all’Agenzia, trova la fattura solo nella sua area riservata');
    return { piva:piva, cf:cf, sdi:sdi, pec:pec,
      xml: g('CessionarioCommittente',
        g('DatiAnagrafici', (piva ? g('IdFiscaleIVA', t('IdPaese', 'IT') + t('IdCodice', piva)) : '') + t('CodiceFiscale', cf) +
          g('Anagrafica', persona ? t('Nome', nome) + t('Cognome', cognome) : t('Denominazione', rag))) +
        g('Sede', t('Indirizzo', via) + t('CAP', cp) + t('Comune', comune) + t('Provincia', prov) + t('Nazione', 'IT'))) };
  }

  function righe(job, errori){
    var l = [];
    function una(cod, descr, q, prezzo, sconto, um){
      q = Math.round((Number(q) || 0) * 1000) / 1000; prezzo = Number(prezzo) || 0; sconto = Number(sconto) || 0;
      if(q <= 0) return;
      if(prezzo < 0) errori.push('Riga con prezzo negativo: ' + descr);
      l.push({ codice:testo(cod, 35), descr:testo(descr, 1000) || testo(cod, 35) || 'Ricambio', q:q, um:um, prezzo:prezzo, sconto:sconto, totale:r2(q * prezzo * (1 - sconto / 100)) });
    }
    (job.ricambi || []).forEach(function(x){
      if(x.testo){ var tx = testo(x.descrizione, 1000); if(tx) l.push({ codice:'', descr:tx, q:0, prezzo:0, sconto:0, totale:0, testo:true }); return; }
      if(x.iva != null && x.iva !== '' && Number(x.iva) !== IVA) errori.push('IVA ' + x.iva + '% su «' + x.descrizione + '»: per ora si fa solo il 22%');
      una(x.codice, x.descrizione, x.qty, x.prezzo, x.sconto, x.um || 'NR');
    });
    (job.manodopera || []).forEach(function(x){ una('', x.descrizione || 'Manodopera', x.ore, x.prezzo, x.sconto, 'ORE'); });
    if(!l.some(function(x){ return !x.testo; })) errori.push('Non ci sono righe');
    return l;
  }

  function genera(job, cliente, dati){
    dati = dati || {};
    var errori = [], avvisi = [], cl = intestatario(cliente, errori, avvisi), l = righe(job, errori), aliq = job.margine ? 0 : IVA;
    if(!/\d/.test(dati.numero || '') || !/^[\x21-\x7e]{1,20}$/.test(dati.numero)) errori.push('Numero della fattura mancante o non valido');
    if(!/^\d{4}-\d{2}-\d{2}$/.test(dati.data || '')) errori.push('Data della fattura mancante');
    if(!/^[A-Za-z0-9]{1,5}$/.test(dati.progressivo || '')) errori.push('Progressivo del file mancante (massimo 5 lettere o cifre)');
    var somma = function(){ return r2(l.reduce(function(a, x){ return a + x.totale; }, 0)); };
    var imponibile = somma(), imposta = r2(imponibile * aliq / 100), totale = r2(imponibile + imposta);

    // «Totale da pagare» più basso: niente riga a parte (Gianluca, 29/12/2026), lo sconto va dentro la riga più grossa
    if(job.arrotonda != null && l.length){
      var voluto = r2(job.arrotonda), impV = r2(voluto / (1 + aliq / 100)), diff = r2(imponibile - impV);
      var grossa = l.reduce(function(a, x){ return x.totale > a.totale ? x : a; });
      if(diff < 0 || diff >= grossa.totale) errori.push('Il totale da pagare non si riesce a riportare sulle righe');
      else {
        grossa.abbuono = diff / grossa.q; grossa.totale = r2(grossa.totale - diff);
        imponibile = somma(); imposta = r2(voluto - imponibile); totale = voluto;
      }
    }
    var atteso = r2(job.arrotonda != null ? job.arrotonda : job.totale);
    if(Math.abs(totale - atteso) > 0.02) errori.push('La fattura fa ' + f2(totale) + ' € ma la scheda ' + f2(atteso) + ' €');
    else if(totale !== atteso) avvisi.push('Differenza di arrotondamento: fattura ' + f2(totale) + ' €, scheda ' + f2(atteso) + ' €');
    if(totale <= 0) errori.push('Il totale è zero');
    l.forEach(function(x){
      if(job.margine && PAROLE_IVA.test(x.descr)) errori.push('Fattura a margine, ma una riga parla di IVA: «' + x.descr.slice(0, 60) + '»');
      if(!job.margine && PAROLE_MARGINE.test(x.descr)) errori.push('Fattura con IVA, ma una riga cita il regime del margine: «' + x.descr.slice(0, 60) + '»');
    });
    if(job.iva != null && Math.abs(Number(job.iva) - imposta) > 0.02) errori.push(job.margine ? 'Fattura a margine: non può avere IVA (c’è scritto ' + f2(job.iva) + ' €)' : 'IVA sbagliata: c’è scritto ' + f2(job.iva) + ' €, deve essere ' + f2(imposta) + ' €');
    if(dati.nota){
      if(!/\d/.test(dati.nota.numero || '') || !/^[\x21-\x7e]([\x20-\x7e]{0,18}[\x21-\x7e])?$/.test(dati.nota.numero)) errori.push('Numero della fattura da stornare mancante o non valido');
      if(!/^\d{4}-\d{2}-\d{2}$/.test(dati.nota.data || '')) errori.push('Data della fattura da stornare mancante');
      else if(dati.nota.data > dati.data) errori.push('La fattura da stornare è successiva alla nota di credito');
    }
    var mp = dati.pagamento ? PAGAMENTI[dati.pagamento] : '';
    if(dati.pagamento && !mp) errori.push('Modalità di pagamento non prevista: ' + dati.pagamento);
    var iban = String(dati.iban || '').toUpperCase().replace(/\s/g, ''), abi = String(dati.abi || '').trim(), cab = String(dati.cab || '').trim();
    if(dati.scadenza && !/^\d{4}-\d{2}-\d{2}$/.test(dati.scadenza)) errori.push('Scadenza del pagamento non valida');
    else if(dati.scadenza && dati.scadenza < dati.data) errori.push('La scadenza del pagamento è prima della data della fattura');
    if(mp === 'MP05' && iban && !ibanOk(iban)) errori.push('IBAN non valido');
    if(mp === 'MP05' && !iban) avvisi.push('Bonifico senza IBAN: il cliente non sa dove pagare');
    if(mp === 'MP12'){
      if((abi && !/^\d{5}$/.test(abi)) || (cab && !/^\d{5}$/.test(cab))) errori.push('ABI e CAB sono di 5 cifre');
      if(!abi || !cab) avvisi.push('RiBa senza ABI e CAB della banca del cliente');
      if(!dati.scadenza) errori.push('RiBa: manca la scadenza');
    }
    var esito = { xml:null, nomeFile:null, imponibile:imponibile, imposta:imposta, totale:totale, errori:errori, avvisi:avvisi };
    if(errori.length) return esito;

    var v = dati.veicolo || {}, km = parseInt(v.km, 10) || 0;
    var causale = testo([v.modello, v.targa && 'Targa ' + v.targa, km > 0 && 'Km ' + km, job.numero && 'Scheda ' + job.numero].filter(Boolean).join(' - '), 200);
    var linee = l.map(function(x, i){
      return g('DettaglioLinee', t('NumeroLinea', i + 1) + (x.codice ? g('CodiceArticolo', t('CodiceTipo', 'INTERNO') + t('CodiceValore', x.codice)) : '') +
        t('Descrizione', x.descr) + (x.testo ? '' : t('Quantita', dec(x.q)) + t('UnitaMisura', x.um)) + t('PrezzoUnitario', dec(x.prezzo)) +
        (x.sconto > 0 ? g('ScontoMaggiorazione', t('Tipo', 'SC') + t('Percentuale', f2(x.sconto))) : '') +
        (x.abbuono > 0 ? g('ScontoMaggiorazione', t('Tipo', 'SC') + t('Importo', dec(x.abbuono))) : '') +
        t('PrezzoTotale', f2(x.totale)) + t('AliquotaIVA', f2(aliq)) + (job.margine ? t('Natura', MARGINE.natura) : ''));
    }).join('');
    var header = g('FatturaElettronicaHeader',
      g('DatiTrasmissione', g('IdTrasmittente', t('IdPaese', 'IT') + t('IdCodice', dati.trasmittente || TRASMITTENTE)) + t('ProgressivoInvio', dati.progressivo) + t('FormatoTrasmissione', 'FPR12') + t('CodiceDestinatario', cl.sdi) + t('PECDestinatario', cl.pec)) +
      g('CedentePrestatore',
        g('DatiAnagrafici', g('IdFiscaleIVA', t('IdPaese', 'IT') + t('IdCodice', AZIENDA.piva)) + t('CodiceFiscale', AZIENDA.piva) + g('Anagrafica', t('Denominazione', AZIENDA.nome)) + t('RegimeFiscale', AZIENDA.regime)) +
        g('Sede', t('Indirizzo', AZIENDA.indirizzo) + t('CAP', AZIENDA.cap) + t('Comune', AZIENDA.comune) + t('Provincia', AZIENDA.provincia) + t('Nazione', 'IT')) +
        g('IscrizioneREA', t('Ufficio', 'MN') + t('NumeroREA', AZIENDA.rea) + t('CapitaleSociale', '150000.00') + t('SocioUnico', 'SM') + t('StatoLiquidazione', 'LN'))) + cl.xml);
    var corpo = g('FatturaElettronicaBody',
      g('DatiGenerali', g('DatiGeneraliDocumento', t('TipoDocumento', dati.nota ? 'TD04' : 'TD01') + t('Divisa', 'EUR') + t('Data', dati.data) + t('Numero', dati.numero) + t('ImportoTotaleDocumento', f2(totale)) + t('Causale', causale)) + (dati.nota ? g('DatiFattureCollegate', t('IdDocumento', dati.nota.numero) + t('Data', dati.nota.data)) : '')) +
      g('DatiBeniServizi', linee + g('DatiRiepilogo', t('AliquotaIVA', f2(aliq)) + (job.margine ? t('Natura', MARGINE.natura) : '') + t('ImponibileImporto', f2(imponibile)) + t('Imposta', f2(imposta)) + (job.margine ? t('RiferimentoNormativo', MARGINE.norma) : t('EsigibilitaIVA', 'I')))) +
      (mp ? g('DatiPagamento', t('CondizioniPagamento', 'TP02') + g('DettaglioPagamento', t('ModalitaPagamento', mp) + t('DataScadenzaPagamento', dati.scadenza) + t('ImportoPagamento', f2(totale)) + (mp === 'MP05' ? t('IBAN', iban) : '') + (mp === 'MP12' ? t('ABI', abi) + t('CAB', cab) : ''))) : ''));
    esito.xml = '<?xml version="1.0" encoding="UTF-8"?>\n<p:FatturaElettronica versione="FPR12" xmlns:p="http://ivaservizi.agenziaentrate.gov.it/docs/xsd/fatture/v1.2">' + header + corpo + '</p:FatturaElettronica>\n';
    esito.nomeFile = 'IT' + AZIENDA.piva + '_' + dati.progressivo + '.xml';
    return esito;
  }

  radice.FatturaXml = { genera:genera, pivaOk:pivaOk, cfOk:cfOk, cap:cap, ibanOk:ibanOk };
})(typeof window !== 'undefined' ? window : globalThis);
