/* ============================================================
   DURATA, PREZZO E KM COMPRESI DEL NOLEGGIO (regole di Gianluca, 01/01/2027)
   Un conto solo per planning, Noleggio Fast, calendario di Cesare e Amministrazione.
   Prezzo e km seguono la durata: 10 giorni a tariffa settimanale = 1 settimana + 3 giorni
   (Panda: 250 + 3 × 40 = 370 €; km 500 + 300 = 800).
   - a settimana: una settimana intera come minimo, poi i giorni in più a prezzo di giorno
   - al mese: un mese intero come minimo, poi settimane e giorni in più. Stesso giorno del mese dopo = mese pieno, a qualsiasi ora
   - se i giorni in più costano quanto un'altra settimana (o un altro mese) si conta quella, con i suoi km
   - prezzo o km concordati diversi dal listino: anche i giorni in più cambiano in proporzione
   - vettura senza listino: il prezzo dei giorni in più non si sa, restano settimane e mesi interi come prima
   o = { per, dal, oraDal, al, oraAl, listino:{ giorno, settimana, mese } }  (listino IVA compresa o esclusa, purché tutto uguale)
   ============================================================ */
(function(){
  var DAY = 86400000, BASE = { settimana:500, mese:1500 }, GIORNO = 100;
  var NOMI = { giorno:['giorno', 'giorni'], settimana:['settimana', 'settimane'], mese:['mese', 'mesi'] };
  function ms(k){ var p = k.split('-').map(Number); return Date.UTC(p[0], p[1] - 1, p[2]); }
  function mesiDopo(k, n){ var p = k.split('-').map(Number), ult = new Date(Date.UTC(p[0], p[1] - 1 + n + 1, 0)).getUTCDate(); return Date.UTC(p[0], p[1] - 1 + n, Math.min(p[2], ult)); }
  function r2(x){ x = Number(x) || 0; return Math.round((x + (x >= 0 ? 1e-9 : -1e-9)) * 100) / 100; }
  function nome(um, q){ return q + ' ' + NOMI[um][q === 1 ? 0 : 1]; }
  // giorni di 24 ore dal ritiro, come nel resto del planning
  function giorni(dal, oraDal, al, oraAl){ return Math.max(1, Math.round((ms(al) - ms(dal)) / DAY) + ((oraAl || '') > (oraDal || '') ? 1 : 0)); }
  function listinoOk(L){ return !!L && L.giorno > 0 && L.settimana > 0 && L.mese > 0; }
  // parti della durata: la prima è sempre nell'unità della tariffa
  function parti(o){
    var g = giorni(o.dal, o.oraDal, o.al, o.oraAl), L = listinoOk(o.listino) ? o.listino : null, p = [], r, s, d, m = 0;
    if(o.per === 'giorno') return [{ um:'giorno', q:g }];
    if(o.per === 'settimana'){
      s = Math.max(1, Math.floor(g / 7)); d = Math.max(0, g - s * 7);
      if(d && L && d * L.giorno >= L.settimana){ s++; d = 0; }
      p.push({ um:'settimana', q:s }); if(d) p.push({ um:'giorno', q:d });
      return p;
    }
    if(o.per === 'mese'){
      while(mesiDopo(o.dal, m + 1) <= ms(o.al)) m++;
      r = m && mesiDopo(o.dal, m) !== ms(o.al) ? g - Math.round((mesiDopo(o.dal, m) - ms(o.dal)) / DAY) : 0; m = Math.max(1, m);
      s = Math.floor(r / 7); d = r % 7;
      if(d && L && d * L.giorno >= L.settimana){ s++; d = 0; }
      if(L && s * L.settimana + d * L.giorno >= L.mese){ m++; s = d = 0; }
      p.push({ um:'mese', q:m }); if(s) p.push({ um:'settimana', q:s }); if(d) p.push({ um:'giorno', q:d });
      return p;
    }
    return [];
  }
  function compresi(o){
    var lim = Number(o.limite), g = giorni(o.dal, o.oraDal, o.al, o.oraAl), f = lim / (BASE[o.per] || 1), km = 0, resto = 0, come = [];
    parti(o).forEach(function(x, i){
      var k = i === 0 ? x.q * lim : x.um === 'settimana' ? x.q * BASE.settimana * f : Math.min(x.q * GIORNO, BASE.settimana) * f;
      if(i === 0) km = k; else resto += k;
      come.push(nome(x.um, x.q) + (i ? ' in più' : '') + ': ' + Math.round(k).toLocaleString('it-IT'));
    });
    if(!come.length) return { km:Math.round(lim), giorni:g, come:'in tutto' };
    return { km:Math.round(km + Math.min(resto, lim)), giorni:g, come:come.join(' + ') };
  }
  // o.prezzo = prezzo concordato per unità (giorno, settimana, mese) o in tutto. Torna le parti con il loro prezzo e la somma.
  function prezzo(o){
    var P = Number(o.prezzo) || 0, g = giorni(o.dal, o.oraDal, o.al, o.oraAl), L = listinoOk(o.listino) ? o.listino : null, l;
    if(!NOMI[o.per]) l = [{ um:'', q:1, pz:P }];
    else if(!L && o.per !== 'giorno') l = [{ um:o.per, q:o.per === 'settimana' ? Math.ceil(g / 7) : Math.max(1, Math.round(g / 30)), pz:P }];
    else l = parti(o).map(function(x, i){ return { um:x.um, q:x.q, pz:i === 0 ? P : r2(L[x.um] * P / L[o.per]) }; });
    return { giorni:g, parti:l, unita:l.reduce(function(a, x){ return a + x.q; }, 0), totale:r2(l.reduce(function(a, x){ return a + r2(x.q * x.pz); }, 0)),
      durata:l.map(function(x){ return x.um ? nome(x.um, x.q) : 'in tutto'; }).join(' + ') };
  }
  // dall'imponibile al totale IVA compresa; il listino è in euro interi, quindi si tolgono i centesimi di arrotondamento
  function ivato(c, iva){ var t = r2(c.totale * (1 + iva / 100)); return Math.abs(t - Math.round(t)) <= 0.011 * c.unita ? Math.round(t) : t; }
  window.NolKm = { compresi:compresi, giorni:giorni, parti:parti, prezzo:prezzo, ivato:ivato, nome:nome };
})();
