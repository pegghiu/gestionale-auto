/* ============================================================
   SCHEDE PROMEK DA FATTURARE (Gianluca, 02/01/2027)
   Schede di lavoro 2026 rimaste su ProMEK senza documento (-CAF, -CA, -CAA fino al 28/12/2026), copiate una volta
   nella tabella promek_schede. Da qui si creano BOZZE officina (senza numero): una fattura unica per cliente
   oppure una per scheda, a scelta ogni volta. Oppure si tolgono dalla lista (già pagata, già fatturata).
   Il doppio lo blocca il database (promek_bozza). Eliminando la bozza la scheda torna da fare.
   ============================================================ */
(function(){
  var esc = function(s){ return String(s == null ? '' : s).replace(/[&<>"]/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]; }); };
  var eur = function(n){ return (Number(n) || 0).toLocaleString('it-IT', { minimumFractionDigits:2, maximumFractionDigits:2 }) + ' €'; };
  var gg = function(d){ return String(d || '').slice(0, 10).split('-').reverse().join('/'); };
  var libera = function(s){ return !s.esclusa_at && !inFattura(s); };
  var inFattura = function(s){ return !!(s.documenti && s.documenti.stato !== 'annullato'); };
  var importo = function(s){ return Math.round((Number(s.imp22) * 1.22 + Number(s.imp0)) * 100 + 1e-6) / 100; };
  var dest = function(s){ return s.intestatario || s.cliente_nome; };
  var chiave = function(s){ return s.cliente_id || dest(s).toLowerCase().replace(/[^a-z0-9à-ù]/g, ''); };
  var CSS = '#psOver{position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:40;display:flex;justify-content:center;padding:24px 12px}#psOver .fin{background:#FFF;border-radius:10px;width:min(980px,100%);display:flex;flex-direction:column;max-height:100%;overflow:hidden}' +
    '#psOver .tes,#psOver .pie{padding:12px 20px;display:flex;gap:10px;align-items:center;flex-wrap:wrap}#psOver .tes{border-bottom:1px solid #DEDAD4}#psOver .tes b{font-size:17px;margin-right:auto}#psOver .pie{border-top:1px solid #DEDAD4;background:#FAF9F7}#psOver .pie>span{margin-right:auto}' +
    '#psOver .fil{padding:12px 20px 0;display:flex;gap:8px;flex-wrap:wrap}#psOver .fil input{flex:1 1 180px}#psOver .cor{padding:12px 20px;overflow:auto;flex:1}' +
    '#psOver button{font:600 14px "Helvetica Neue",Arial,sans-serif;padding:9px 14px;border-radius:6px;border:1px solid #C4C0B8;background:#FFF;color:#1A1A1A;cursor:pointer;min-height:40px}#psOver button[aria-pressed=true]{background:#1A1A1A;border-color:#1A1A1A;color:#FFF}#psOver button.pri{background:#E85A00;border-color:#E85A00;color:#FFF}#psOver button:disabled{opacity:.45;cursor:default}' +
    '#psOver .cli{border:1px solid #DEDAD4;border-radius:8px;margin-bottom:10px}#psOver label.r1{display:flex;gap:10px;align-items:flex-start;padding:9px 12px;cursor:pointer}#psOver label.r1+label.r1{border-top:1px solid #EEE}#psOver .capo{background:#F5F3EF;border-radius:8px 8px 0 0;font-weight:700}#psOver input[type=checkbox],#psOver input[type=radio]{width:20px;height:20px;min-height:0;flex:none;margin:0}' +
    '#psOver .tx{flex:1;min-width:0}#psOver .im{white-space:nowrap;font-variant-numeric:tabular-nums;font-weight:700}#psOver .pz{display:block;font-size:13px;color:#706C65;font-weight:400}#psOver .av{display:block;font-size:13px;color:#6B5200;background:#FFF3C4;border-radius:5px;padding:4px 8px;margin-top:4px;font-weight:400}#psOver .iva{flex-basis:100%;display:flex;gap:14px;flex-wrap:wrap;align-items:center;background:#FFF3C4;border-radius:6px;padding:8px 12px;font-size:13px}#psOver .iva label{display:flex;gap:6px;align-items:center}' +
    '#psMsg{flex-basis:100%;border-radius:6px;padding:8px 12px;font-size:13px;background:#FBE9E9;color:#8C1D1D}#psMsg.ok{background:#CDEFD9;color:#1F7A35}#psMsg:empty{display:none}@media(max-width:640px){#psOver{padding:0}#psOver .fin{border-radius:0}#psOver .tes,#psOver .pie,#psOver .cor{padding-left:12px;padding-right:12px}}';

  async function leggi(sb){
    var r = await sb.from('promek_schede').select('id,numero,suffisso,data,cliente_id,cliente_nome,intestatario,targa,modello,totale,imp22,imp0,note,avviso,esclusa_at,esclusa_motivo,documenti(stato)').order('data').order('id');
    if(r.error) throw new Error('Schede ProMEK non lette: ' + r.error.message);
    return r.data;
  }
  async function quante(sb){ return (await leggi(sb)).filter(libera).length; }

  // opz = { sb, dopo() }
  async function apri(opz){
    var sb = opz.sb, tutte = await leggi(sb), vista = 'fare', suff = '', testo = '', scelte = new Set(), iva0 = '', togli = false, lavoro = false;
    if(!document.getElementById('psCss')){ var st = document.createElement('style'); st.id = 'psCss'; st.textContent = CSS; document.head.appendChild(st); }
    var v = document.getElementById('psOver'); if(v) v.remove();
    var o = document.createElement('div'); o.id = 'psOver';
    o.innerHTML = '<div class="fin" role="dialog" aria-modal="true" aria-label="Schede ProMEK da fatturare"><div class="tes"><b>Schede ProMEK 2026 da fatturare</b><button type="button" id="psX">Chiudi</button></div><div class="fil" id="psFil"></div><div class="fil"><input type="search" id="psCerca" placeholder="Cliente, targa o numero" aria-label="Cerca"></div><div class="cor" id="psCor"></div><div class="pie" id="psPie"></div><div class="pie" style="border:0;padding-top:0"><div id="psMsg" role="status"></div></div></div>';
    document.body.appendChild(o);
    var $ = function(i){ return o.querySelector('#' + i); };
    function msg(t, ok){ $('psMsg').textContent = t || ''; $('psMsg').className = ok ? 'ok' : ''; }
    var diVista = function(s){ return vista === 'fare' ? libera(s) : vista === 'fatte' ? inFattura(s) : !!s.esclusa_at && !inFattura(s); };
    function visibili(){ return tutte.filter(function(s){ return diVista(s) && (!suff || s.suffisso === suff) && (!testo || [s.numero, s.cliente_nome, s.intestatario, s.targa].join(' ').toUpperCase().indexOf(testo) >= 0); }); }
    function prese(){ return tutte.filter(function(s){ return scelte.has(s.id); }); }
    function disegna(){
      var n = function(f){ return tutte.filter(f).length; }, b = function(k, val, t){ return '<button type="button" data-' + k + '="' + val + '" aria-pressed="' + ((k === 'vista' ? vista : suff) === val) + '">' + t + '</button>'; };
      var qui = tutte.filter(diVista), ns = function(x){ return qui.filter(function(s){ return !x || s.suffisso === x; }).length; };
      $('psFil').innerHTML = b('vista', 'fare', 'Da fare · ' + n(libera)) + b('vista', 'fatte', 'In fattura · ' + n(inFattura)) + b('vista', 'tolte', 'Tolte · ' + n(function(s){ return s.esclusa_at && !inFattura(s); })) + '<span style="flex-basis:100%"></span>' + b('suff', '', 'Tutte · ' + ns('')) + b('suff', 'CAF', '-CAF · ' + ns('CAF')) + b('suff', 'CA', '-CA · ' + ns('CA')) + b('suff', 'CAA', '-CAA · ' + ns('CAA'));
      var l = visibili(), gr = new Map(), sel = vista !== 'fatte';
      l.forEach(function(s){ var k = chiave(s); if(!gr.has(k)) gr.set(k, []); gr.get(k).push(s); });
      var gruppi = Array.from(gr.values()).sort(function(a, c){ return dest(a[0]).localeCompare(dest(c[0]), 'it'); });
      $('psCor').innerHTML = gruppi.map(function(g){
        var tot = g.reduce(function(a, s){ return a + importo(s); }, 0), tutti = g.every(function(s){ return scelte.has(s.id); });
        return '<div class="cli"><label class="r1 capo">' + (sel ? '<input type="checkbox" data-g="' + g.map(function(s){ return s.id; }).join(',') + '"' + (tutti ? ' checked' : '') + '>' : '') + '<span class="tx">' + esc(dest(g[0])) + (g[0].cliente_id ? '' : '<span class="av">Non trovato in anagrafica: il cliente si sceglie aprendo la bozza</span>') + '</span><span class="im">' + eur(tot) + '</span></label>' +
          g.map(function(s){ return '<label class="r1">' + (sel ? '<input type="checkbox" data-id="' + s.id + '"' + (scelte.has(s.id) ? ' checked' : '') + '>' : '') + '<span class="tx">' + s.numero + '-' + s.suffisso + ' del ' + gg(s.data) + (s.targa ? ' · <b>' + esc(s.targa) + '</b>' : '') + '<span class="pz">' + esc(s.modello || '') + (s.intestatario ? ' · veicolo di ' + esc(s.cliente_nome) : '') + '</span>' +
            (s.esclusa_motivo ? '<span class="pz">Tolta: ' + esc(s.esclusa_motivo) + '</span>' : '') + (s.note ? '<span class="pz">Note ProMEK: ' + esc(s.note) + '</span>' : '') +
            (s.suffisso === 'CAA' && vista === 'fare' ? '<span class="av">Acconto già preso: la bozza è per l’intero lavoro, non solo per il resto</span>' : '') + (Number(s.imp0) ? '<span class="av">' + eur(s.imp0) + ' scritti in ProMEK senza IVA</span>' : '') + (s.avviso ? '<span class="av">' + esc(s.avviso) + '</span>' : '') + '</span><span class="im">' + eur(importo(s)) + '</span></label>'; }).join('') + '</div>';
      }).join('') || '<div class="sotto">Nessuna scheda qui.</div>';
      piede();
    }
    function piede(){
      var p = prese(), unico = new Set(p.map(chiave)).size === 1, z = p.some(function(s){ return Number(s.imp0); }), no = !p.length || lavoro;
      if(!z) iva0 = '';
      var tot = p.reduce(function(a, s){ return a + Number(s.imp22) * 1.22 + Number(s.imp0) * (iva0 === 'aggiungi' ? 1.22 : 1); }, 0), d = function(x){ return x ? ' disabled' : ''; };
      $('psPie').hidden = vista === 'fatte';
      $('psPie').innerHTML = vista === 'tolte' ? '<span>' + p.length + ' scelte</span><button type="button" data-fa="rimetti"' + d(no) + '>Rimetti in lista</button>' :
        togli ? '<span>Perché togli ' + (p.length === 1 ? 'questa scheda' : 'queste ' + p.length + ' schede') + '?</span><button type="button" data-togli="Già pagata">Già pagata</button><button type="button" data-togli="Già fatturata">Già fatturata</button><button type="button" data-togli="Da non fatturare">Da non fatturare</button><button type="button" data-fa="indietro">Annulla</button>' :
        (z ? '<div class="iva"><span>I prezzi senza IVA:</span><label><input type="radio" name="psIva" value="compresa"' + (iva0 === 'compresa' ? ' checked' : '') + '>sono già finali (IVA compresa)</label><label><input type="radio" name="psIva" value="aggiungi"' + (iva0 === 'aggiungi' ? ' checked' : '') + '>vanno aumentati del 22%</label></div>' : '') +
        '<span>' + (p.length ? p.length + (p.length === 1 ? ' scheda · ' : ' schede · ') + '<b>' + eur(tot) + '</b>' + (unico ? '' : '<span class="pz">Clienti diversi: niente fattura unica</span>') : 'Scegli le schede') + '</span>' +
        '<button type="button" data-fa="togli"' + d(no) + '>Togli dalla lista</button><button type="button" data-fa="singole"' + d(no || z && !iva0) + '>Una bozza per scheda</button><button type="button" class="pri" data-fa="unica"' + d(no || !unico || z && !iva0) + '>Fattura unica</button>';
    }
    async function chiama(f, dati){ var r = await sb.rpc(f, dati); if(r.error) throw new Error(r.error.message); if(!r.data.ok) throw new Error(r.data.errore); return r.data; }
    async function fai(azione, motivo){
      if(lavoro) return; lavoro = true; msg(''); piede();
      var p = prese(), ids = p.map(function(s){ return s.id; }), fatte = 0, err = '';
      try {
        if(azione === 'unica'){ await chiama('promek_bozza', { p_ids:ids, p_modo:'unica', p_iva0:iva0 || null }); fatte = 1; scelte.clear(); }
        else if(azione === 'singole') for(var i = 0; i < p.length; i++){ await chiama('promek_bozza', { p_ids:[p[i].id], p_modo:'dettaglio', p_iva0:Number(p[i].imp0) ? iva0 : null }); fatte++; scelte.delete(p[i].id); }
        else { await chiama('promek_togli', { p_ids:ids, p_motivo:motivo || null }); scelte.clear(); }
      } catch(e){ err = e.message || String(e); }
      togli = false; lavoro = false;
      try { tutte = await leggi(sb); } catch(e){ err = err || e.message; }
      scelte.forEach(function(id){ if(!tutte.some(function(s){ return s.id === id && diVista(s); })) scelte.delete(id); });
      disegna();
      if(fatte) await opz.dopo();
      msg((fatte ? (fatte === 1 ? 'Creata 1 bozza' : 'Create ' + fatte + ' bozze') + ': la trovi nella lista fatture, si può ancora modificare. ' : '') + (err ? 'Non riuscito: ' + err : fatte ? '' : 'Fatto.'), !err);
    }
    o.addEventListener('change', function(ev){
      var t = ev.target; msg('');
      if(t.name === 'psIva'){ iva0 = t.value; piede(); return; }
      var ids = t.dataset.g ? t.dataset.g.split(',').map(Number) : t.dataset.id ? [Number(t.dataset.id)] : null; if(!ids) return;
      ids.forEach(function(i){ if(t.checked) scelte.add(i); else scelte.delete(i); });
      o.querySelectorAll('[data-id]').forEach(function(c){ c.checked = scelte.has(Number(c.dataset.id)); });
      o.querySelectorAll('[data-g]').forEach(function(c){ c.checked = c.dataset.g.split(',').every(function(i){ return scelte.has(Number(i)); }); });
      togli = false; piede();
    });
    o.addEventListener('click', function(ev){
      var b = ev.target.closest('button'); if(!b || b.disabled || lavoro) return; var d = b.dataset;
      if(b.id === 'psX'){ o.remove(); opz.dopo(); return; }
      if(d.vista !== undefined){ vista = d.vista; suff = ''; scelte.clear(); togli = false; msg(''); disegna(); }
      else if(d.suff !== undefined){ suff = d.suff; scelte.clear(); togli = false; disegna(); }
      else if(d.togli) fai('togli', d.togli);
      else if(d.fa === 'togli' || d.fa === 'indietro'){ togli = d.fa === 'togli'; piede(); }
      else if(d.fa) fai(d.fa);
    });
    // le schede scelte ma nascoste dalla ricerca non devono finire in fattura
    $('psCerca').oninput = function(){ testo = this.value.trim().toUpperCase(); scelte.clear(); togli = false; disegna(); };
    disegna(); $('psCerca').focus();
  }
  window.PromekSchede = { apri:apri, quante:quante };
})();
