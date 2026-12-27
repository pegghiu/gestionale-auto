/* ============================================================
   SCRIVI SU PROMEK — bottone condiviso (scheda.html, schede.html)
   Mette la scheda in coda (tabella promek_richieste). L'agente sul
   PC dell'ufficio prepara in ProMEK la fattura o il documento non
   fiscale e riporta qui l'esito. Niente viene emesso da qui.
   ============================================================ */
(function(){
  var TIPI = { fattura:'Fattura', dnf:'Documento non fiscale' };
  var STATI = {
    in_coda:        { t:'In coda per ProMEK',   c:'#1A4FAA' },
    in_lavorazione: { t:'Scrittura in corso',   c:'#E85A00' },
    scritta:        { t:'Scritta in ProMEK',    c:'#1F7A35' },
    errore:         { t:'Non riuscita',         c:'#B82020' },
    annullata:      { t:'Richiesta annullata',  c:'#9A9690' }
  };
  var COL = 'id,scheda_id,numero_scheda,tipo_documento,stato,created_at,eseguita_at,promek_numero,promek_url,esito,richiesta_da';

  function esc(s){ return String(s == null ? '' : s).replace(/[&<>"]/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]; }); }
  function euro(n){ return '€ ' + (Number(n)||0).toLocaleString('it-IT',{minimumFractionDigits:2,maximumFractionDigits:2}); }
  function quando(ts){
    if(!ts) return '';
    try { return new Date(ts).toLocaleString('it-IT',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',timeZone:'Europe/Rome'}); }
    catch(e){ return ''; }
  }
  function avviso(msg, tipo){ if(typeof window.toast === 'function') window.toast(msg, tipo||''); }
  function spiegaErrore(e){
    var m = (e && (e.message || e.details)) || String(e || '');
    if(/promek_richieste/.test(m) && /schema cache|does not exist|not find/i.test(m)) return 'La coda ProMEK non è ancora attiva nel database.';
    if(e && e.code === '23505') return 'Per questa scheda c’è già una richiesta in coda.';
    return m || 'Errore sconosciuto';
  }

  // Ultima richiesta di una scheda (o null)
  async function ultima(sb, schedaId){
    var r = await sb.from('promek_richieste').select(COL).eq('scheda_id', schedaId)
      .order('created_at', {ascending:false}).limit(1);
    if(r.error) throw r.error;
    return (r.data && r.data[0]) || null;
  }
  // Ultima richiesta per ogni scheda: { scheda_id: richiesta }
  async function tutte(sb){
    var mappa = {};
    try {
      var r = await sb.from('promek_richieste').select(COL).order('created_at', {ascending:false}).limit(1000);
      if(r.error) throw r.error;
      (r.data||[]).forEach(function(x){ if(!mappa[x.scheda_id]) mappa[x.scheda_id] = x; });
    } catch(e){ /* coda non attiva: nessun segno in lista */ }
    return mappa;
  }

  // Testo breve dello stato (per la lista e per la scheda)
  function etichetta(q){
    if(!q) return null;
    var s = STATI[q.stato] || { t:q.stato, c:'#9A9690' };
    var tipo = TIPI[q.tipo_documento] || q.tipo_documento;
    var testo = s.t + ' — ' + tipo;
    if(q.stato === 'scritta' && q.promek_numero) testo += ' n. ' + q.promek_numero;
    return { testo:testo, colore:s.c, quando:quando(q.eseguita_at || q.created_at), esito:q.esito||'', url:q.promek_url||'' };
  }
  function rigaStato(q){
    var e = etichetta(q); if(!e) return '';
    return '<div style="display:flex;gap:8px;align-items:flex-start;font-size:13px;line-height:1.4">' +
      '<span style="width:9px;height:9px;border-radius:50%;background:'+e.colore+';flex-shrink:0;margin-top:5px"></span>' +
      '<span><b>'+esc(e.testo)+'</b>' + (e.quando ? ' <span style="color:#706C65">· '+esc(e.quando)+'</span>' : '') +
      (e.esito ? '<br><span style="color:#706C65">'+esc(e.esito)+'</span>' : '') +
      (e.url ? '<br><a href="'+esc(e.url)+'" target="_blank" rel="noopener" style="color:#1A4FAA">Apri in ProMEK</a>' : '') +
      '</span></div>';
  }

  function chiudi(){ var o = document.getElementById('pmkOverlay'); if(o) o.remove(); }

  // Apre la finestra di scelta. scheda = {id, numero, targa, cliente, totale, avviso}
  async function apri(sb, scheda, dopo){
    chiudi();
    var o = document.createElement('div');
    o.id = 'pmkOverlay';
    o.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:900;display:flex;align-items:center;justify-content:center;font-family:inherit';
    o.innerHTML =
      '<div style="background:#FFF;border-radius:10px;width:min(520px,calc(100vw - 32px));max-height:88vh;overflow:auto;box-shadow:0 20px 60px rgba(0,0,0,.3)">' +
        '<div style="padding:16px 20px;border-bottom:1px solid #DDD9D2;display:flex;justify-content:space-between;align-items:center">' +
          '<span style="font-size:17px;font-weight:700">Scrivi su ProMEK</span>' +
          '<button type="button" id="pmkX" style="background:none;border:none;font-size:22px;cursor:pointer;color:#706C65;line-height:1">×</button>' +
        '</div>' +
        '<div style="padding:18px 20px;display:flex;flex-direction:column;gap:14px">' +
          '<div style="font-size:14px"><b style="font-family:monospace;font-size:15px">'+esc(scheda.numero||'')+'</b>' +
            (scheda.targa ? ' · '+esc(scheda.targa) : '') + (scheda.cliente ? ' · '+esc(scheda.cliente) : '') +
            '<div style="margin-top:4px;font-weight:700">Totale scheda '+euro(scheda.totale)+'</div></div>' +
          (scheda.avviso ? '<div style="background:#FFF4E5;border:1px solid #F0C27A;border-radius:6px;padding:10px 12px;font-size:13px">'+esc(scheda.avviso)+'</div>' : '') +
          '<div id="pmkStato" style="font-size:13px;color:#706C65">Controllo richieste precedenti…</div>' +
          '<div id="pmkScelte" style="display:none;flex-direction:column;gap:10px">' +
            '<div style="font-size:13px;font-weight:600">Che documento vuoi in ProMEK?</div>' +
            '<button type="button" data-tipo="fattura" class="pmkBtn" style="padding:14px 16px;border:2px solid #E85A00;background:#E85A00;color:#FFF;border-radius:8px;font-size:16px;font-weight:700;cursor:pointer">Fattura</button>' +
            '<button type="button" data-tipo="dnf" class="pmkBtn" style="padding:14px 16px;border:2px solid #1A1A1A;background:#FFF;color:#1A1A1A;border-radius:8px;font-size:16px;font-weight:700;cursor:pointer">Documento non fiscale</button>' +
          '</div>' +
          '<div style="font-size:12px;color:#706C65;line-height:1.45">Il documento viene preparato in ProMEK dal PC dell’ufficio e resta da controllare: la fattura non viene inviata all’Agenzia delle Entrate e niente viene stampato o consegnato al cliente.</div>' +
        '</div>' +
      '</div>';
    document.body.appendChild(o);
    o.addEventListener('click', function(ev){ if(ev.target === o) chiudi(); });
    document.getElementById('pmkX').onclick = chiudi;

    var box = document.getElementById('pmkStato');
    var scelte = document.getElementById('pmkScelte');
    var prec = null;
    try { prec = await ultima(sb, scheda.id); }
    catch(e){ box.innerHTML = '<span style="color:#B82020">'+esc(spiegaErrore(e))+'</span>'; return; }

    var attiva = prec && (prec.stato === 'in_coda' || prec.stato === 'in_lavorazione');
    box.style.color = '#1A1A1A';
    if(!prec){ box.style.display = 'none'; }
    else {
      box.innerHTML = rigaStato(prec) +
        (prec.stato === 'in_coda' ? '<div style="margin-top:10px"><button type="button" id="pmkAnnulla" style="padding:7px 12px;border:1px solid #DDD9D2;background:#FFF;border-radius:6px;cursor:pointer;font-size:13px">Annulla la richiesta</button></div>' : '') +
        (prec.stato === 'scritta' ? '<div style="margin-top:8px;color:#B82020;font-weight:600">Attenzione: richiederla di nuovo crea un secondo documento in ProMEK.</div>' : '');
      var a = document.getElementById('pmkAnnulla');
      if(a) a.onclick = async function(){
        a.disabled = true;
        var r = await sb.from('promek_richieste').update({stato:'annullata', esito:'Annullata dal gestionale'}).eq('id', prec.id).eq('stato','in_coda');
        if(r.error){ avviso(spiegaErrore(r.error), 'err'); a.disabled = false; return; }
        avviso('Richiesta ProMEK annullata');
        chiudi(); if(dopo) dopo();
      };
    }
    if(attiva) return;               // già in coda: niente doppioni
    scelte.style.display = 'flex';

    Array.prototype.forEach.call(o.querySelectorAll('.pmkBtn'), function(b){
      b.onclick = async function(){
        Array.prototype.forEach.call(o.querySelectorAll('.pmkBtn'), function(x){ x.disabled = true; x.style.opacity = '.6'; });
        var email = '';
        try { var s = await sb.auth.getSession(); email = (s.data && s.data.session && s.data.session.user.email) || ''; } catch(e){}
        var r = await sb.from('promek_richieste').insert({
          scheda_id: scheda.id, numero_scheda: scheda.numero || null, targa: scheda.targa || null,
          tipo_documento: b.getAttribute('data-tipo'), totale_scheda: Number(scheda.totale)||0, richiesta_da: email
        });
        if(r.error){
          avviso(spiegaErrore(r.error), 'err');
          Array.prototype.forEach.call(o.querySelectorAll('.pmkBtn'), function(x){ x.disabled = false; x.style.opacity = '1'; });
          return;
        }
        avviso('In coda per ProMEK: ' + TIPI[b.getAttribute('data-tipo')], 'ok');
        chiudi(); if(dopo) dopo();
      };
    });
  }

  window.PromekUI = { apri:apri, ultima:ultima, tutte:tutte, etichetta:etichetta, rigaStato:rigaStato, TIPI:TIPI };
})();
