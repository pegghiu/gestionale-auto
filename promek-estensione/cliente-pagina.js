// Cliente nuovo scritto nella scheda del gestionale (29/12/2026): apre "Inserimento cliente" di ProMEK con i dati già scritti.
// Prima ricontrolla che in ProMEK non ci sia già. NON salva: «Salva» lo preme la persona.
(function(){
  function esc(s){ return String(s == null ? '' : s).replace(/[&<>"]/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]; }); }
  function pulito(t){ return String(t || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); }
  function nome(x){ return String(x || '').toUpperCase().split(/[^A-Z0-9À-Ú]+/).filter(Boolean).sort().join(' '); }
  var barraEl;
  function barra(html, colore){
    if(!barraEl){ barraEl = document.createElement('div'); barraEl.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:99999;padding:12px 18px;color:#FFF;font:15px/1.45 Arial,sans-serif;box-shadow:0 -4px 18px rgba(0,0,0,.3)'; document.body.appendChild(barraEl); document.body.style.paddingBottom = '80px'; }
    barraEl.style.background = colore || '#1A1A1A'; barraEl.innerHTML = html;
  }
  async function leggi(u){
    var r = await fetch('/anagrafiche/api/clienti' + u, { headers:{ 'X-Requested-With':'XMLHttpRequest', 'Accept':'application/json' } });
    if(!r.ok) throw new Error('ricerca clienti: ' + r.status);
    return r.json();
  }
  async function giaPresente(c){
    var cf = pulito(c.cf), pi = pulito(c.piva), n = c.ragione_sociale || [c.cognome, c.nome].filter(Boolean).join(' '), j;
    var codici = [['codice_fiscale', cf], ['partita_iva', pi]];
    for(var i = 0; i < 2; i++) if(codici[i][1]){
      j = await leggi('?' + new URLSearchParams([['page','1'], codici[i]]));
      if(j && Array.isArray(j.data) && j.data.length) return { codice_fiscale: codici[i][1] };
    }
    j = await leggi('/autocomplete?' + new URLSearchParams([['fields[]','nominativo'],['nominativo',n],['escludi_archiviato','1']]));
    return (Array.isArray(j) ? j : []).map(function(x){ return x.cliente || x; }).filter(function(k){
      return nome(k.ragione_sociale || (k.cognome + ' ' + k.nome)) === nome(n) && !(cf && pulito(k.codice_fiscale).length > 5) && !(pi && pulito(k.partita_iva).length > 5);   // omonimo con altro codice: è un'altra persona
    })[0] || null;
  }
  function metti(n, v){
    var e = document.querySelector('#form [name="' + n + '"]'); if(!e) return false; if(!v) return true;
    e.value = v; if(e.value !== String(v)) return false;
    ['input','change'].forEach(function(t){ e.dispatchEvent(new Event(t, { bubbles:true })); });
    return true;
  }
  // Tipo cliente di ProMEK: solo quando è sicuro, altrimenti lo sceglie la persona
  function tipo(c){
    if(c.tipo !== 'b2b') return '1';
    if(/^[A-Z]{6}[A-Z0-9]{10}$/.test(pulito(c.cf))) return '2';
    if(/(^|\s)(S\.?R\.?L\.?S?\.?|S\.?P\.?A\.?|S\.?N\.?C\.?|S\.?A\.?S\.?|SOC\.?|SOCIETA'?|COOP\.?)(\s|$)/.test(c.ragione_sociale || '') && (!c.piva || /^\d{11}$/.test(c.piva))) return '3';
    return '';
  }
  async function compila(c){
    var chi = c.ragione_sociale || [c.cognome, c.nome].filter(Boolean).join(' ');
    if(!document.querySelector('#form [name="main[cognome]"]')){ barra('Modulo cliente non trovato: ProMEK potrebbe essere cambiato. Inserisci ' + esc(chi) + ' a mano.', '#B82020'); return; }
    if(!c.forza){
      barra('<b>Gestionale Paghera Auto</b> — controllo che ' + esc(chi) + ' non sia già in ProMEK…');
      var k = await giaPresente(c);
      if(k){ barra('<b>' + esc(chi) + ' è già in ProMEK</b>' + (k.codice_fiscale ? ' (' + esc(k.codice_fiscale) + ')' : '') + ': non serve inserirlo. Puoi chiudere questa scheda.', '#1F7A35'); return; }
    }
    var no = [], t = tipo(c);
    [['main[tipi_anagrafiche_id]', t], ['main[nome]', c.nome], ['main[cognome]', c.cognome], ['main[ragione_sociale]', c.ragione_sociale], ['main[partita_iva]', c.piva],
     ['main[codice_fiscale]', c.cf || (c.tipo === 'b2b' && /^\d{11}$/.test(c.piva || '') ? c.piva : '')], ['main[telefono]', c.telefono], ['main[cellulare]', c.cellulare], ['main[email]', c.email], ['main[email_pec]', c.pec],
     ['main[sdi]', c.codice_sdi === '0000000' ? '' : c.codice_sdi], ['indirizzo1[indirizzo]', c.indirizzo], ['indirizzo1[cap]', c.cap], ['indirizzo1[localita]', c.comune], ['indirizzo1[provincia]', c.provincia]]
      .forEach(function(x){ if(!metti(x[0], x[1])) no.push(x[0].replace(/^.*\[|\]$/g, '').replace(/_/g, ' ')); });
    // ProMEK dal CAP riscrive da solo località e provincia: dopo un attimo rimetto quelle del cliente
    if(c.cap && c.comune){
      await new Promise(function(r){ setTimeout(r, 1800); });
      [['indirizzo1[localita]', c.comune], ['indirizzo1[provincia]', c.provincia]].forEach(function(x){ var e = document.querySelector('#form [name="' + x[0] + '"]'); if(e && x[1] && String(e.value).toUpperCase() !== x[1]) e.value = x[1]; });
    }
    if(!t) no.unshift('tipo cliente');
    barra('<b>' + esc(chi) + '</b>: dati scritti dal gestionale, <b>non ancora salvati</b>. ' + (no.length ? '⚠️ Da completare tu: ' + esc(no.join(', ')) + '. ' : '') + 'Controlla e premi «Salva».', no.length ? '#B86B00' : '#1A1A1A');
  }
  chrome.runtime.sendMessage({ type:'CLI_JOB' }, function(c){
    if(chrome.runtime.lastError || !c) return;
    compila(c).catch(function(e){ barra('Non ho potuto preparare il cliente: ' + esc(e && e.message || e) + '. Niente è stato salvato.', '#B82020'); });
  });
})();
