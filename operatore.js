/* ============================================================
   ACCESSO OPERATORI OFFICINA — Paghera Auto
   Modulo riutilizzabile per le pagine usate dai ragazzi in officina.
   La password si inserisce solo la prima volta su ogni dispositivo:
   poi il dispositivo ricorda chi sei finché non tocchi "Cambia utente".

   Uso in una pagina (dopo aver creato il client Supabase `_sb`):
     const op = await Operatore.richiedi(_sb);   // { token, nome }
     ... _sb.rpc('nome_funzione', { p_token: op.token, ... })
   Se una funzione risponde SESSIONE_NON_VALIDA:
     Operatore.dimentica(); poi di nuovo Operatore.richiedi(_sb)
   ============================================================ */
(function(){
  var KEY = 'pa_operatore';
  function leggi(){ try { var o = JSON.parse(localStorage.getItem(KEY) || 'null'); return o && o.token && o.nome ? o : null; } catch(e){ return null; } }
  function salva(o){ try { localStorage.setItem(KEY, JSON.stringify(o)); } catch(e){} }
  function dimentica(){ try { localStorage.removeItem(KEY); } catch(e){} }
  function esc(s){ return String(s == null ? '' : s).replace(/[&<>"]/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]; }); }

  var CSS = '#op-ov{position:fixed;inset:0;z-index:1000;background:#EDEBE6;display:flex;align-items:flex-start;justify-content:center;padding:24px 16px;overflow:auto;font-family:"Helvetica Neue",Arial,-apple-system,sans-serif;color:#1A1A1A}'
    + '#op-ov .op-card{width:100%;max-width:420px;background:#fff;border:1px solid #DEDAD4;border-radius:14px;padding:28px 24px;box-shadow:0 8px 30px rgba(0,0,0,.06);margin-top:4vh}'
    + '#op-ov .op-brand{font-size:13px;letter-spacing:.14em;text-transform:uppercase;color:#E85A00;font-weight:700;margin-bottom:4px}'
    + '#op-ov h1{font-size:22px;margin:0 0 18px}'
    + '#op-ov label{display:block;font-size:13px;font-weight:600;margin:14px 0 6px;color:#555}'
    + '#op-ov .op-nomi{display:grid;grid-template-columns:1fr 1fr;gap:8px}'
    + '#op-ov .op-nomi button{min-height:52px;border:1px solid #DEDAD4;background:#fff;border-radius:10px;font:600 16px inherit;color:#1A1A1A;cursor:pointer}'
    + '#op-ov .op-nomi button[aria-pressed="true"]{background:#1A1A1A;border-color:#1A1A1A;color:#fff}'
    + '#op-ov input{width:100%;padding:13px 12px;font-size:16px;border:1px solid #DEDAD4;border-radius:10px;font-family:inherit;outline:none}'
    + '#op-ov input:focus{border-color:#E85A00}'
    + '#op-ov .op-ok{width:100%;margin-top:20px;min-height:52px;font-size:16px;font-weight:600;color:#fff;background:#E85A00;border:0;border-radius:10px;cursor:pointer}'
    + '#op-ov .op-ok:disabled{opacity:.6}'
    + '#op-ov .op-msg{margin-top:12px;font-size:14px;min-height:20px;color:#B82020}'
    + '#op-ov .op-info{font-size:14px;color:#706C65;margin-top:8px}';

  function richiedi(sb){
    var gia = leggi();
    if (gia) return Promise.resolve(gia);
    return new Promise(function(resolve){
      if (!document.getElementById('op-css')){ var st = document.createElement('style'); st.id = 'op-css'; st.textContent = CSS; document.head.appendChild(st); }
      var ov = document.createElement('div'); ov.id = 'op-ov';
      ov.innerHTML = '<form class="op-card" id="op-form" autocomplete="off">'
        + '<div class="op-brand">Paghera Auto</div><h1>Accesso officina</h1>'
        + '<label>Chi sei?</label><div class="op-nomi" id="op-nomi"><div class="op-info">Carico i nomi…</div></div>'
        + '<div id="op-pw" hidden>'
        + '<label for="op-p1" id="op-l1">Password</label><input id="op-p1" type="password" autocomplete="off">'
        + '<div id="op-b2" hidden><label for="op-p2">Ripeti la password</label><input id="op-p2" type="password" autocomplete="off"></div>'
        + '<div class="op-info" id="op-info"></div>'
        + '<button class="op-ok" id="op-ok" type="submit">Entra</button></div>'
        + '<div class="op-msg" id="op-msg"></div></form>';
      document.body.appendChild(ov);
      var $ = function(id){ return document.getElementById(id); };
      var lista = [], scelto = null;
      function disegna(){
        $('op-nomi').innerHTML = lista.map(function(o){ return '<button type="button" data-n="' + esc(o.nome) + '" aria-pressed="' + (scelto && scelto.nome === o.nome) + '">' + esc(o.nome) + '</button>'; }).join('')
          || '<div class="op-info">Nessun operatore attivo. Avvisa il titolare.</div>';
      }
      function caricaNomi(){
        sb.rpc('op_lista').then(function(r){
          if (r.error){ $('op-nomi').innerHTML = '<div class="op-info">Nomi non disponibili. Controlla la connessione e ricarica la pagina.</div>'; return; }
          lista = r.data || []; disegna();
        });
      }
      $('op-nomi').addEventListener('click', function(ev){
        var b = ev.target.closest('button[data-n]'); if (!b) return;
        scelto = lista.filter(function(o){ return o.nome === b.dataset.n; })[0]; disegna();
        $('op-pw').hidden = false; $('op-msg').textContent = ''; $('op-p1').value = ''; $('op-p2').value = '';
        $('op-b2').hidden = !scelto.da_attivare;
        $('op-l1').textContent = scelto.da_attivare ? 'Scegli la tua password (almeno 6 caratteri)' : 'Password';
        $('op-info').textContent = scelto.da_attivare ? 'È il tuo primo accesso: la password che scrivi adesso diventa la tua. Su questo dispositivo non ti verrà più chiesta.' : 'Su questo dispositivo non ti verrà più chiesta.';
        $('op-ok').textContent = scelto.da_attivare ? 'Salva ed entra' : 'Entra';
        $('op-p1').focus();
      });
      $('op-form').addEventListener('submit', function(ev){
        ev.preventDefault();
        if (!scelto) return;
        var p1 = $('op-p1').value, p2 = $('op-p2').value;
        if (scelto.da_attivare && p1.length < 6){ $('op-msg').textContent = 'La password deve avere almeno 6 caratteri.'; return; }
        if (scelto.da_attivare && p1 !== p2){ $('op-msg').textContent = 'Le due password non sono uguali.'; return; }
        $('op-ok').disabled = true; $('op-msg').textContent = '';
        sb.rpc('op_login', { p_nome: scelto.nome, p_password: p1 }).then(function(r){
          $('op-ok').disabled = false;
          if (r.error || !r.data){ $('op-msg').textContent = 'Accesso non riuscito. Controlla la connessione e riprova.'; return; }
          if (!r.data.ok){ $('op-msg').textContent = r.data.errore || 'Accesso non riuscito.'; if (scelto.da_attivare) caricaNomi(); return; }
          var o = { token: r.data.token, nome: r.data.nome }; salva(o); ov.remove(); resolve(o);
        });
      });
      caricaNomi();
    });
  }
  function esci(sb){
    var o = leggi(); dimentica();
    if (o && sb) return sb.rpc('op_logout', { p_token: o.token }).then(function(){}, function(){});
    return Promise.resolve();
  }
  window.Operatore = { richiedi: richiedi, attuale: leggi, dimentica: dimentica, esci: esci };
})();
