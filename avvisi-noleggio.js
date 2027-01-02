/* Avviso in alto: richieste di noleggio arrivate dal link del cliente, da confermare (02/01/2027, chiesto da Gianluca).
   Si vede in index.html, amministrazione.html e officina.html solo a chi è entrato con l'accesso completo dell'ufficio.
   «Più tardi» lo riduce a una striscia per un'ora; una richiesta nuova lo riapre. */
(function(){
  if (window.AvvisiNoleggio || !window.supabase) return; window.AvvisiNoleggio = true;
  var mio = document.currentScript && document.currentScript.hasAttribute('data-proprio'), sb; // officina.html usa un collegamento senza login: lì ne serve uno proprio
  try { sb = mio ? null : _sb; } catch(e){ sb = null; }
  if (!sb) sb = window.supabase.createClient('https://iztrrgqkzsovorcmixum.supabase.co', 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Iml6dHJyZ3FrenNvdm9yY21peHVtIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzQyMDI3NzMsImV4cCI6MjA4OTc3ODc3M30.3IyUCDpFs9x_iSi5C4asodt5_O3F_cwgdb3eBkoQh3U');
  var CHIAVE = 'nol_avviso', ORA = 3600000, lista = [], modelli = null, scatola = null, confermate = {}, ultimo = 0;
  function el(t, c, x){ var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
  function memo(){ try { return JSON.parse(localStorage.getItem(CHIAVE) || '{}') || {}; } catch(e){ return {}; } }
  function giorno(k, ora){ var p = String(k).split('-').map(Number); return new Date(Date.UTC(p[0], p[1] - 1, p[2])).toLocaleDateString('it-IT', { weekday:'short', day:'numeric', month:'short', timeZone:'UTC' }) + (ora ? ' ore ' + ora : ''); }
  function oggi(){ return new Date().toLocaleDateString('sv-SE', { timeZone:'Europe/Rome' }); }
  function numero(t){ var n = String(t || '').replace(/\D/g, '').replace(/^00/, ''); return /^3\d{8,9}$/.test(n) ? '39' + n : n.length >= 11 ? n : ''; }
  function stile(){
    if (document.getElementById('avn-css')) return; var s = el('style'); s.id = 'avn-css';
    s.textContent = '#avn{position:fixed;top:10px;left:50%;transform:translateX(-50%);width:min(560px,calc(100vw - 20px));max-height:calc(100vh - 20px);overflow:auto;z-index:15000;background:#FFF;color:#1A1A1A;border:2px solid #E85A00;border-radius:14px;box-shadow:0 10px 34px rgba(0,0,0,.28);text-align:left;font:16px/1.4 "Helvetica Neue",Arial,-apple-system,sans-serif}'
      + '#avn *{box-sizing:border-box}#avn .avn-t{display:flex;align-items:center;gap:10px;padding:10px 10px 10px 16px;background:#FFF3EC;position:sticky;top:0}#avn .avn-t b{flex:1;font-size:17px}'
      + '#avn .avn-r{padding:14px 16px;border-top:1px solid #E5E0D8}#avn .avn-r b{font-size:17px}#avn .avn-r p{margin:4px 0 0}#avn .avn-r small{color:#6B665E;font-size:14px}'
      + '#avn .avn-z{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}#avn button,#avn a.avn-b{font:inherit;font-weight:700;min-height:44px;padding:8px 16px;border-radius:10px;border:1.5px solid #B9B2A6;background:#FFF;color:#1A1A1A;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center}'
      + '#avn .avn-si{background:#1E7A46!important;border-color:#1E7A46!important;color:#FFF!important}#avn button:disabled{opacity:.55}#avn .avn-ok{color:#14562A;font-weight:700}#avn .avn-ko{color:#A3221B;font-weight:700}#avn :focus-visible{outline:3px solid #E85A00;outline-offset:2px}'
      + '#avn.avn-min{width:auto;border-radius:26px}#avn.avn-min button{border:0;border-radius:26px;background:#FFF3EC;white-space:nowrap}@media print{#avn{display:none}}';
    document.head.appendChild(s);
  }
  function chiudi(){ if (scatola){ scatola.remove(); scatola = null; } }
  function disegna(){
    var fuoco = scatola && scatola.contains(document.activeElement); chiudi();
    if (!lista.length) return; stile();
    var m = memo(), visti = m.visti || [], ridotto = m.fino > Date.now() && lista.every(function(b){ return visti.indexOf(b.id) >= 0; });
    var da = lista.filter(function(b){ return !confermate[b.id]; }).length, titolo = da === 1 ? '1 richiesta di noleggio da confermare' : da + ' richieste di noleggio da confermare';
    scatola = el('section'); scatola.id = 'avn'; scatola.setAttribute('aria-label', 'Richieste di noleggio dal link');
    if (ridotto){ if (!da){ chiudi(); return; } scatola.className = 'avn-min'; var ap = el('button', null, '🔑 ' + titolo); ap.type = 'button'; ap.onclick = function(){ try { localStorage.removeItem(CHIAVE); } catch(e){} disegna(); }; scatola.append(ap); document.body.append(scatola); return; }
    var t = el('div', 'avn-t'), tt = el('b', null, da ? '🔑 ' + titolo : '✓ Tutto confermato'), pt = el('button', null, da ? 'Più tardi' : 'Chiudi'); tt.setAttribute('role', 'status'); pt.type = 'button';
    pt.onclick = function(){ lista = lista.filter(function(b){ return !confermate[b.id]; }); try { localStorage.setItem(CHIAVE, JSON.stringify({ fino:Date.now() + ORA, visti:lista.map(function(b){ return b.id; }) })); } catch(e){ lista = []; } disegna(); };
    t.append(tt, pt); scatola.append(t);
    lista.forEach(function(b){
      var r = el('div', 'avn-r'), auto = (modelli && modelli[b.car_id]) || 'Veicolo', p = el('p', null, auto), z = el('div', 'avn-z');
      r.append(el('b', null, b.cliente || 'Senza nome'), p, el('p', null, 'Dal ' + giorno(b.dal, b.ora_dal) + ' al ' + giorno(b.al, b.ora_al)));
      if (b.tel){ var w = el('p'), a = el('a', null, b.tel); a.href = 'tel:' + String(b.tel).replace(/[^0-9+]/g, ''); a.style.color = 'inherit'; w.append('Tel. ', a); r.append(w); }
      r.append(el('small', null, 'Arrivata il ' + new Date(b.creato_il).toLocaleString('it-IT', { dateStyle:'short', timeStyle:'short', timeZone:'Europe/Rome' })));
      var apri = el('a', 'avn-b', 'Apri nel planning'); apri.href = 'noleggio.html?apri=' + encodeURIComponent(b.id);
      if (confermate[b.id]){
        r.append(el('p', 'avn-ok', '✓ Confermata. Il cliente non riceve avvisi da solo: scrivigli tu.'));
        var n = numero(b.tel); if (n){ var wa = el('a', 'avn-b avn-si', 'Avvisa su WhatsApp'); wa.target = '_blank'; wa.rel = 'noopener';
          wa.href = 'https://wa.me/' + n + '?text=' + encodeURIComponent('Buongiorno, le confermiamo il noleggio ' + auto.replace(/ · [A-Z0-9]+$/, '') + ': ritiro ' + giorno(b.dal, b.ora_dal) + ', riconsegna ' + giorno(b.al, b.ora_al) + '. Se non lo ha già fatto, completi dati e foto dei documenti dal link ricevuto. Grazie, Paghera Auto'); z.append(wa); }
      } else {
        var si = el('button', 'avn-si', 'Conferma'), err = el('p', 'avn-ko'); si.type = 'button'; err.hidden = true; err.setAttribute('role', 'alert');
        si.onclick = async function(){
          si.disabled = true; si.textContent = 'Salvo…'; err.hidden = true;
          try {
            var x = await sb.from('nol_prenotazioni').update({ stato:'confermata' }).eq('id', b.id).eq('stato', 'opzione').select('id');
            if (x.error) throw x.error;
            if (!x.data.length){ await leggi(true); return; }   // già confermata o tolta da qualcun altro
            confermate[b.id] = true; disegna();
          } catch(e){ si.disabled = false; si.textContent = 'Conferma'; err.textContent = 'Non sono riuscito a salvare. Riprova.'; err.hidden = false; }
        };
        z.append(si); r.append(err);
      }
      z.append(apri); r.append(z); scatola.append(r);
    });
    document.body.append(scatola); if (fuoco) pt.focus();
  }
  async function leggi(forza){
    if (!forza && (document.hidden || Date.now() - ultimo < 20000)) return; ultimo = Date.now();
    try {
      var r = await sb.from('nol_prenotazioni').select('id,cliente,tel,car_id,dal,ora_dal,al,ora_al,creato_il').eq('origine', 'online').eq('stato', 'opzione').gte('al', oggi()).order('creato_il');
      if (r.error) return;
      if (r.data.length && !modelli){ var f = await sb.from('nol_flotta').select('id,modello,targa'); if (!f.error){ modelli = {}; f.data.forEach(function(c){ modelli[c.id] = c.modello + (c.targa ? ' · ' + c.targa : ''); }); } }
      var nuova = lista.filter(function(b){ return confermate[b.id]; }).concat(r.data), firma = function(l){ return l.map(function(b){ return b.id + b.dal + b.al + b.car_id; }).join(); };
      var m = memo(), scaduto = scatola && scatola.className === 'avn-min' && !(m.fino > Date.now());
      if (firma(nuova) !== firma(lista) || scaduto){ lista = nuova; disegna(); }
    } catch(e){}
  }
  (async function(){
    try {
      var s = await sb.auth.getSession(); if (!s.data || !s.data.session) return;
      var u = await sb.rpc('ufficio_completo'); if (u.error || u.data !== true) return;
    } catch(e){ return; }
    await leggi(true); setInterval(leggi, 60000); document.addEventListener('visibilitychange', function(){ leggi(); });
  })();
})();
