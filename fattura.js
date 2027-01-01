/* ============================================================
   FATTURA DAL GESTIONALE (Openapi → SdI) — SPENTA (31/12/2026)
   Si vede solo aprendo la scheda con &fattura=prova nell'indirizzo:
   in «Chiudi & Fattura» compare un tasto in più con l'anteprima.
   In prova si può mandare solo una fattura FINTA (cliente inventato)
   all'ambiente di prova di Openapi, con la funzione «fattura-prova».
   Qui non c'è nessun codice che manda una fattura vera, assegna un
   numero o cambia la scheda: si aggiunge quando la prova è riuscita.
   Serie (Gianluca): officina SENZA suffisso (F è solo la sigla interna, 01/01/2027) e -L Ayvens nascono dalla scheda; -N noleggio,
   -V vendite con IVA esposta e -C vendite a margine avranno la loro strada.
   ============================================================ */
(function(){
  var ABILITATI = ['Gianluca', 'Luca', 'Enrico'];
  var EMAIL = 'officina.paghera@gmail.com';
  var FINTO = { tipo:'b2c', nome:'MARIO', cognome:'ROSSI', ragione_sociale:'ROSSI MARIO', cf:'RSSMRA80A01H501U', indirizzo:'VIA DI PROVA 1', cap:'46043', comune:'CASTIGLIONE DELLE STIVIERE', provincia:'MN', codice_sdi:'0000000' };
  var MODI = { '':'Non indicato', bonifico:'Bonifico', carta:'Carta', contanti:'Contanti', assegno:'Assegno' };
  var SERIE = { OFFICINA:'F', AYVENS:'L' };
  var puo = false;

  function esc(s){ return String(s == null ? '' : s).replace(/[&<>"]/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]; }); }
  function num(n, d){ return (Number(n) || 0).toLocaleString('it-IT', { minimumFractionDigits:2, maximumFractionDigits:d || 2 }); }
  function oggi(){ var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function inProva(){ return new URLSearchParams(location.search).get('fattura') === 'prova'; }
  function chiudi(){ var o = document.getElementById('fatOverlay'); if(o) o.remove(); }
  function caso(n){ var s = ''; while(s.length < n) s += '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ'[Math.floor(Math.random() * 34)]; return s; }

  async function leggi(sb, id){
    var a = await sb.from('rapportini').select('id,numero,divisione,targa,modello,km,cliente_id,fattura_a_id,doc_promek').eq('id', id).single();
    if(a.error) throw a.error;
    var chi = a.data.fattura_a_id || a.data.cliente_id, c = null;
    if(chi){ var b = await sb.from('clienti').select('*').eq('id', chi).single(); if(b.error) throw b.error; c = b.data; }
    return { scheda:a.data, cliente:c, job:await window.PromekUI.prepara(sb, id, 'fattura') };
  }
  function calcola(d, cliente, pagamento, numero, progressivo){
    return window.FatturaXml.genera(d.job, cliente, { numero:numero, data:oggi(), progressivo:progressivo, veicolo:d.scheda, pagamento:pagamento });
  }

  function disegna(d, pagamento){
    var serie = SERIE[d.scheda.divisione], e = calcola(d, d.cliente, pagamento, serie === 'L' ? '1-L' : '1', '00001'), c = d.cliente || {}, h = '';
    if(!serie) e.errori.push('Le schede ' + (d.scheda.divisione || 'senza divisione') + ' non si fatturano da qui');
    else h += '<div style="font-size:13px;color:#706C65">Serie <b style="color:#1A1A1A">' + (serie === 'F' ? 'Officina (numero senza suffisso)' : '-' + serie) + '</b></div>';
    var riga = function(a, b, st){ return '<div style="display:flex;justify-content:space-between;gap:12px;padding:3px 0;' + (st || '') + '"><span>' + a + '</span><span style="white-space:nowrap">' + b + '</span></div>'; };
    h += '<div style="font-size:14px"><b>' + esc(c.ragione_sociale || [c.cognome, c.nome].filter(Boolean).join(' ') || d.job.cliente || 'Cliente non collegato') + '</b><br><span style="color:#706C65">' +
      esc([c.indirizzo, [window.FatturaXml.cap(c.cap), c.comune].filter(Boolean).join(' '), c.provincia].filter(Boolean).join(', ')) + '<br>' + esc([c.piva && 'P.IVA ' + c.piva, c.cf && 'C.F. ' + c.cf].filter(Boolean).join(' · ')) + '</span></div>';
    h += '<div style="border-top:1px solid #DDD9D2;border-bottom:1px solid #DDD9D2;padding:8px 0;font-size:13px">';
    (d.job.ricambi || []).forEach(function(x){ h += riga(esc(x.descrizione || x.codice) + ' <span style="color:#706C65">' + num(x.qty, 3) + ' × ' + num(x.prezzo) + (x.sconto > 0 ? ' − ' + num(x.sconto) + '%' : '') + '</span>', num(x.qty * x.prezzo * (1 - (x.sconto || 0) / 100))); });
    (d.job.manodopera || []).forEach(function(x){ h += riga(esc(x.descrizione) + ' <span style="color:#706C65">' + num(x.ore, 3) + ' ore × ' + num(x.prezzo) + (x.sconto > 0 ? ' − ' + num(x.sconto) + '%' : '') + '</span>', num(x.ore * x.prezzo * (1 - (x.sconto || 0) / 100))); });
    if(d.job.arrotonda != null) h += '<div style="color:#706C65;padding-top:4px">Lo sconto per arrivare a ' + num(d.job.arrotonda) + ' € va dentro la riga più grossa.</div>';
    h += '</div><div style="font-size:14px">' + riga('Imponibile', num(e.imponibile) + ' €') + riga('IVA 22%', num(e.imposta) + ' €') + riga('Totale', num(e.totale) + ' €', 'font-weight:700;font-size:16px') + '</div>';
    if(d.scheda.doc_promek) h += '<div style="background:#FBE9E9;border:1px solid #E3A9A9;border-radius:6px;padding:10px 12px;font-size:13px">Questa scheda ha già un documento ProMEK: <b>' + esc(d.scheda.doc_promek) + '</b>. Non va fatturata di nuovo.</div>';
    if(e.errori.length) h += '<div style="background:#FBE9E9;border:1px solid #E3A9A9;border-radius:6px;padding:10px 12px;font-size:13px"><b>Così la fattura non si può fare:</b><br>' + e.errori.map(function(x){ return '• ' + esc(x); }).join('<br>') + '</div>';
    if(e.avvisi.length) h += '<div style="background:#FFF4E5;border:1px solid #F0C27A;border-radius:6px;padding:10px 12px;font-size:13px">' + e.avvisi.map(function(x){ return '• ' + esc(x); }).join('<br>') + '</div>';
    return h;
  }

  // Openapi risponde con forme diverse: si mostra il messaggio se c'è, altrimenti la risposta com'è
  function dettaglio(r){ var x = r && (r.errore || r.risposta) || r; if(x && typeof x === 'object') x = x.message || JSON.stringify(x); return String(x || 'nessuna risposta').slice(0, 600); }
  async function funzione(sb, corpo){
    var r = await sb.functions.invoke('fattura-prova', { body:corpo });
    if(r.error){ var t = ''; try { t = (await r.error.context.json()).errore; } catch(x){} throw new Error(t || r.error.message); }
    return r.data || {};
  }

  async function apri(sb, id){
    chiudi();
    var o = document.createElement('div'); o.id = 'fatOverlay';
    o.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:910;display:flex;align-items:center;justify-content:center;font-family:inherit';
    o.innerHTML = '<div style="background:#FFF;border-radius:10px;width:min(620px,calc(100vw - 32px));max-height:90vh;overflow:auto;box-shadow:0 20px 60px rgba(0,0,0,.3)">' +
      '<div style="padding:16px 20px;border-bottom:1px solid #DDD9D2;display:flex;justify-content:space-between;align-items:center"><span style="font-size:17px;font-weight:700">Fattura dal gestionale · PROVA</span><button type="button" id="fatX" aria-label="Chiudi" style="background:none;border:none;font-size:22px;cursor:pointer;color:#706C65;line-height:1">×</button></div>' +
      '<div style="padding:18px 20px;display:flex;flex-direction:column;gap:12px"><div id="fatCorpo" style="display:flex;flex-direction:column;gap:12px">Leggo la scheda…</div>' +
      '<label style="font-size:13px;display:flex;gap:8px;align-items:center">Pagamento <select id="fatPag" style="padding:7px 9px;border:1px solid #DDD9D2;border-radius:6px;font:inherit">' + Object.keys(MODI).map(function(k){ return '<option value="' + k + '">' + MODI[k] + '</option>'; }).join('') + '</select></label>' +
      '<button type="button" id="fatFinta" disabled style="padding:13px 16px;border:2px solid #1A4FAA;background:#1A4FAA;color:#FFF;border-radius:8px;font-size:15px;font-weight:700;cursor:pointer">Manda una fattura finta in prova</button>' +
      '<div id="fatMsg" role="status" style="font-size:13px;color:#706C65;line-height:1.45;white-space:pre-wrap;overflow-wrap:anywhere">Usa le righe di questa scheda ma cliente e targa inventati, e va solo nell’ambiente di prova. La scheda non cambia.</div></div></div>';
    document.body.appendChild(o);
    var $ = function(i){ return o.querySelector('#' + i); }, d = null, uuid = null;
    $('fatX').onclick = chiudi;
    o.addEventListener('click', function(ev){ if(ev.target === o) chiudi(); });
    function scrivi(t, c){ $('fatMsg').textContent = t; $('fatMsg').style.color = c || '#706C65'; }
    try { d = await leggi(sb, id); } catch(e){ $('fatCorpo').textContent = 'Non riesco a leggere la scheda: ' + ((e && e.message) || e); return; }
    function rifai(){ $('fatCorpo').innerHTML = disegna(d, $('fatPag').value); }
    $('fatPag').onchange = rifai; rifai(); $('fatFinta').disabled = false;

    async function stato(){
      scrivi('Leggo l’esito…');
      var r = await funzione(sb, { azione:'stato', uuid:uuid });
      if(!r.ok) throw new Error(dettaglio(r));
      var f = r.fattura.risposta && r.fattura.risposta.data || {}, n = r.notifiche.risposta && r.notifiche.risposta.data;
      scrivi('Fattura finta arrivata a Openapi.\nCodice: ' + uuid + '\nStato: ' + (f.marking || dettaglio(r.fattura)) + '\nNotifiche: ' + (Array.isArray(n) && n.length ? n.map(function(x){ return x.type; }).join(', ') : 'nessuna per ora'), '#1F7A35');
    }
    $('fatFinta').onclick = async function(){
      var b = this; b.disabled = true;
      try {
        if(!uuid){
          // anche veicolo e numero di scheda sono inventati: fuori non esce nessuna targa vera
          var df = { scheda:{ modello:'VEICOLO DI PROVA', targa:'AA000AA', km:1000 }, job:Object.assign({}, d.job, { numero:'PROVA' }) };
          var e = calcola(df, FINTO, $('fatPag').value, 'P' + String(Date.now()).slice(-8), caso(5));
          if(e.errori.length) throw new Error(e.errori.join('; '));
          scrivi('Mando la fattura finta…');
          var r = await funzione(sb, { azione:'invia', xml:e.xml });
          var u = r.risposta && r.risposta.data && r.risposta.data.uuid;
          if(!r.ok || !u) throw new Error(dettaglio(r));
          uuid = u; b.textContent = 'Rileggi l’esito';
        }
        await stato();
      } catch(x){ scrivi('Non riuscito: ' + ((x && x.message) || x), '#B82020'); }
      b.disabled = false;
    };
  }

  // Tasto in più nella finestra di «Chiudi & Fattura», senza toccare promek.js
  function aggancia(){
    var P = window.PromekUI; if(!P || P._fattura) return; P._fattura = true;
    var prima = P.apri;
    P.apri = function(sb, scheda){
      var r = prima.apply(this, arguments);
      if(puo && inProva()){
        var x = document.getElementById('pmkX'), corpo = x && x.parentNode.nextElementSibling;
        if(corpo){
          var b = document.createElement('button'); b.type = 'button'; b.id = 'pmkFattura';
          b.style.cssText = 'padding:14px 16px;border:2px solid #1A4FAA;background:#1A4FAA;color:#FFF;border-radius:8px;font-size:16px;font-weight:700;cursor:pointer;font-family:inherit';
          b.innerHTML = 'Fattura dal gestionale<br><span style="font-size:12px;font-weight:600">PROVA: anteprima, non parte niente di vero</span>';
          b.onclick = function(){ var v = document.getElementById('pmkOverlay'); if(v) v.remove(); apri(sb, scheda.id); };
          corpo.insertBefore(b, corpo.children[1] || null);
        }
      }
      return r;
    };
  }
  async function avvio(){
    if(!inProva()) return;
    var sb = null; try { sb = typeof _sb !== 'undefined' ? _sb : null; } catch(e){}
    if(!sb) return;
    try { var r = await sb.rpc('mio_accesso'); puo = !r.error && !!r.data && r.data.ruolo === 'completo' && ABILITATI.indexOf(r.data.nome) >= 0; } catch(e){}
  }
  aggancia(); avvio();
  window.FatturaUI = { apri:apri, configura:function(sb){ return funzione(sb, { azione:'configura', email:EMAIL }); } };
})();
