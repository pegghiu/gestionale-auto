/* ============================================================
   STATO DEI NOLEGGI (Gianluca, 02/01/2027): una regola sola per la lista noleggi e per la prima nota.
   -N  = pagato, documento fiscale ancora da fare        -NA = noleggio finito (o mese scaduto) non ancora pagato
   -NF = fatturato                                       ''  = prenotato, in corso, omaggio o vecchio da controllare
   La sigla si calcola ogni volta da pagamenti e fatture: non è scritta da nessuna parte, quindi non resta indietro.
   Non c'entra con il numero delle fatture (140-N) né dei preventivi (28-NA).
   Fattura = documento del gestionale inviato (documenti.origine = nol:<prenotazione>:<dal>:<al>), riga «Fattura … del …»
   nelle note, oppure mese segnato «Fatta» nel Planning (mesiGestiti).
   Richiede noleggio-km.js.
   ============================================================ */
(function(){
  var IVA = 22, DAY = 86400000;
  var DA_CONTROLLARE = '2026-12-18';   // prima di questo giorno fatture e pagamenti non venivano segnati nel Planning
  function ms(d){ return Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)); }
  function diff(a, b){ return Math.round((ms(b) - ms(a)) / DAY); }
  function piu(d, n){ return new Date(ms(d) + n * DAY).toISOString().slice(0, 10); }
  function mesiDopo(d, n){ var y = +d.slice(0, 4), m = +d.slice(5, 7) - 1 + n, u = new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); return new Date(Date.UTC(y, m, Math.min(+d.slice(8, 10), u))).toISOString().slice(0, 10); }
  function r2(n){ return Math.round((Number(n) || 0) * 100) / 100; }
  function gg(d){ return String(d || '').slice(0, 10).split('-').reverse().join('/'); }
  function conto(b, dal, al, oraAl){ return NolKm.ivato(NolKm.prezzo({ per:b.prezzo_per, prezzo:Number(b.prezzo), dal:dal, oraDal:b.ora_dal, al:al, oraAl:oraAl, listino:b.listino }), IVA); }
  // totale IVA compresa di tutto il noleggio; null se manca il prezzo
  function totale(b){
    var d = b.dati || {};
    if (d.totaleIvato != null && d.totaleIvato !== '') return r2(d.totaleIvato);
    if (b.prezzo == null) return null;
    var ex = Array.isArray(d.extra) ? d.extra.reduce(function(t, x){ return t + (Number(x.importo) || 0); }, 0) : Number(d.extraImporto) || 0;
    return r2(conto(b, b.dal, b.al, b.ora_al) + ex);
  }
  // periodi da fatturare: uno solo, oppure uno al mese per i noleggi di almeno 27 giorni (stesse scadenze del Planning)
  function periodi(b){
    var d = b.dati || {}, tot = totale(b), out = [], k, a, z, ant = d.pagamento === 'anticipato', gd = +d.giornoScad, sm = d.scadMod || {}, somma = 0;
    if (diff(b.dal, b.al) < 27) return [{ k:0, dal:b.dal, al:b.al, scade:b.al, tot:tot }];
    for (k = 1; k < 400; k++){
      a = mesiDopo(b.dal, k - 1); z = mesiDopo(b.dal, k); if (a >= b.al) break;
      // noleggio partito il 31: dopo un mese corto si riparte dal giorno dopo, altrimenti il conto prende un giorno in più
      var ult = z >= b.al, ini = k > 1 && a.slice(8) < b.dal.slice(8) ? piu(a, 1) : a, p = { k:k, dal:ini, al:ult ? b.al : z, scade:ant ? a : ult ? b.al : z };
      if (gd >= 1 && gd <= 31 && (ant || !ult)){
        var u = new Date(Date.UTC(+p.scade.slice(0, 4), +p.scade.slice(5, 7), 0)).getUTCDate(), n = p.scade.slice(0, 8) + String(Math.min(gd, u)).padStart(2, '0');
        p.scade = n < b.dal ? b.dal : n;
      }
      if (sm[k]) p.scade = sm[k];
      p.tot = tot == null || b.prezzo == null ? null : ult ? Math.max(0, r2(tot - somma)) : conto(b, ini, z, b.ora_dal);
      if (p.tot != null) somma = r2(somma + p.tot);
      out.push(p); if (ult) break;
    }
    return out;
  }
  function fattureNote(note){
    var out = [], re = /^\s*Fattura\s+(.+?)\s+del\s+(\d\d\/\d\d\/\d{4})(.*)$/gim, m, q;
    while ((m = re.exec(String(note || '')))){
      q = /dal (\d\d)\/(\d\d)\/(\d{4}) al (\d\d)\/(\d\d)\/(\d{4})/.exec(m[3]);
      out.push({ nome:m[1].replace(/\s+-/g, '-'), dal:q ? q[3] + '-' + q[2] + '-' + q[1] : '', al:q ? q[6] + '-' + q[5] + '-' + q[4] : '' });
    }
    return out;
  }
  function copre(f, p){ return !f.dal || (f.dal === p.dal && f.al === p.al) || (f.dal < p.al && p.dal < f.al); }
  // b = riga di nol_prenotazioni con b.listino; docs = documenti con origine nol:<b.id>:…
  function stato(b, docs, oggi){
    var d = b.dati || {}, tutti = periodi(b), fatti = (Array.isArray(d.mesiGestiti) ? d.mesiGestiti : []).map(Number), tot = totale(b), arr = r2(d.arrotondamento);
    var pag = (Array.isArray(d.pagamenti) ? d.pagamenti : []).filter(function(x){ return x && Number(x.importo) > 0; }), somma = function(l){ return r2(l.reduce(function(t, x){ return t + Number(x.importo); }, 0)); };
    var fatt = fattureNote(d.note), sosp = [];
    (docs || []).forEach(function(x){
      if (x.stato === 'annullato' || x.tipo_doc === 'TD04') return;
      var p = String(x.origine || '').split(':'), f = { nome:x.nome || '', dal:p[2] || '', al:p[3] || '', id:x.id, bozza:x.numero_base === 0 };
      (x.numero_base === 0 || !x.sdi_stato || ['non_inviata', 'scartata', 'rifiutata', 'in_invio'].indexOf(x.sdi_stato) >= 0 ? sosp : fatt).push(f);
    });
    var mensile = tutti.length > 1 || (tutti[0] && tutti[0].k > 0);
    tutti.forEach(function(p){ p.fatto = (p.k > 0 && fatti.indexOf(p.k) >= 0) || fatt.some(function(f){ return copre(f, p); }); p.sospeso = !p.fatto && sosp.filter(function(f){ return copre(f, p); })[0] || null; });
    var finito = b.al < oggi || (b.al === oggi && b.stato === 'chiusa') || b.stato === 'chiusa';
    var aperti = tutti.filter(function(p){ return !p.fatto; }), scaduti = mensile ? aperti.filter(function(p){ return p.scade <= oggi; }) : finito ? aperti : [];
    var r = { sigla:'', nota:'', tot:tot, pagato:somma(pag), contanti:somma(pag.filter(function(x){ return x.metodo === 'contanti'; })), daPagare:0, periodi:scaduti, prossimo:scaduti[0] || aperti[0] || null,
      fatture:fatt.map(function(f){ return f.nome; }), sospeso:sosp[0] || null, mensile:mensile, finito:finito, mesi:tutti.length, mesiFatti:tutti.length - aperti.length };
    if (tot === 0 && !r.pagato){ r.nota = 'Omaggio'; r.periodi = []; r.prossimo = null; return r; }
    if (!aperti.length){ r.sigla = 'NF'; r.daPagare = pag.length && tot != null ? Math.max(0, r2(tot - r.pagato - arr)) : 0; r.nota = pag.length ? (r.daPagare ? 'Fatturato, non tutto pagato' : 'Fatturato e pagato') : 'Fatturato, pagamento non segnato'; return r; }
    // pagamenti che valgono per i periodi aperti: nei mensili quelli dal primo mese non fatturato in poi (con 7 giorni di anticipo)
    var base = scaduti.length ? scaduti : aperti, buoni = mensile ? pag.filter(function(x){ return String(x.data || '') >= piu(base[0].dal, -7); }) : pag;
    var chiesto = base.some(function(p){ return p.tot == null; }) ? null : r2(base.reduce(function(t, p){ return t + p.tot; }, 0)), avuto = somma(buoni);
    if (!mensile && chiesto != null) chiesto = r2(chiesto - arr);
    var saldato = chiesto != null && avuto > 0 && avuto >= chiesto - 0.005;
    if (b.al < DA_CONTROLLARE && !pag.length){ r.controlla = true; r.nota = 'Da controllare: finito prima del ' + gg(DA_CONTROLLARE) + ', fattura e pagamento non segnati'; return r; }
    if (saldato && (!mensile || scaduti.length)){ r.sigla = 'N'; r.nota = 'Pagato, fattura da fare'; return r; }
    if (scaduti.length){
      r.sigla = 'NA'; r.daPagare = chiesto == null ? null : Math.max(0, r2(chiesto - avuto)); r.acconto = avuto;
      r.nota = (avuto ? 'Pagato in parte' : 'Non ancora pagato') + (chiesto == null ? ', prezzo da inserire' : '') + (mensile ? ' · ' + (scaduti.length === 1 ? '1 mese' : scaduti.length + ' mesi') + ' da fatturare' : '');
      return r;
    }
    r.nota = (b.stato === 'confermata' && b.dal > oggi ? 'Prenotato' : 'In corso') + (mensile ? ' · ' + r.mesiFatti + (r.mesiFatti === 1 ? ' mese fatturato' : ' mesi fatturati') : '') + (avuto ? ' · acconto ricevuto' : '');
    return r;
  }
  async function pagine(q){ var out = [], da = 0, r; for (;; da += 1000){ r = await q().range(da, da + 999); if (r.error) throw r.error; out = out.concat(r.data); if (r.data.length < 1000) return out; } }
  // legge tutto e torna le righe già pronte, opzioni escluse
  async function leggi(sb, oggi){
    var x = await Promise.all([
      pagine(function(){ return sb.from('nol_prenotazioni').select('id,car_id,cliente,tel,dal,ora_dal,al,ora_al,stato,prezzo,prezzo_per,dati,aggiornato_il').order('id'); }),
      pagine(function(){ return sb.from('nol_flotta').select('id,modello,targa,riga_extra').order('id'); }),
      pagine(function(){ return sb.from('nol_listino').select('corrispondenze,giorno,settimana,mese,ord').order('ord'); }),
      pagine(function(){ return sb.from('documenti').select('id,origine,numero,numero_base,serie,stato,sdi_stato,tipo_doc').like('origine', 'nol:%').order('id'); })]);
    var auto = {}, doc = {}, netto = function(v){ return r2(Number(v) / (1 + IVA / 100)); };
    x[1].forEach(function(c){ auto[c.id] = c; });
    x[3].forEach(function(f){ var k = f.origine.split(':')[1]; f.nome = f.numero_base ? f.numero_base + '-' + f.serie : 'bozza'; (doc[k] = doc[k] || []).push(f); });
    return x[0].filter(function(b){ return b.stato !== 'opzione' && b.dal && b.al; }).map(function(b){
      var c = auto[b.car_id] || {}, d = b.dati || {}; b.modello = (c.riga_extra ? d.vModello : c.modello) || ''; b.targa = String((c.riga_extra ? d.vTarga : c.targa) || '').toUpperCase();
      var l = x[2].filter(function(q){ return (q.corrispondenze || []).some(function(k){ return b.modello.toLowerCase().indexOf(k) >= 0; }); })[0];
      b.listino = l ? { giorno:netto(l.giorno), settimana:netto(l.settimana), mese:netto(l.mese) } : null;
      b.st = stato(b, doc[b.id], oggi); return b;
    });
  }
  window.NolStato = { stato:stato, leggi:leggi, totale:totale, periodi:periodi, gg:gg, r2:r2 };
})();
