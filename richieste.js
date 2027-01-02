/* ============================================================
   PROPONI UNA MODIFICA — Paghera Auto
   Pulsante presente in tutte le pagine del gestionale: chiunque può
   proporre una funzione nuova, una modifica o segnalare un problema.
   Le proposte finiscono nella tabella `richieste` (funzione richiesta_invia)
   e arrivano al titolare nel riepilogo della sera.

   Uso: <script src="richieste.js"></script> prima di </body>.
   Usa il client Supabase `_sb` della pagina; nelle pagine dell'officina
   prende il nome da operatore.js, nelle pagine dell'ufficio lo chiede
   una volta e lo ricorda.
   ============================================================ */
(function(){
  if (window.__paRichieste) return; window.__paRichieste = true;

  var KEY_NOME = 'pa_richieste_nome';
  function sb(){ try { return (typeof _sb !== 'undefined' && _sb) ? _sb : null; } catch(e){ return null; } }
  function operatore(){ try { return window.Operatore && window.Operatore.attuale ? window.Operatore.attuale() : null; } catch(e){ return null; } }
  function nomeSalvato(){ try { return localStorage.getItem(KEY_NOME) || ''; } catch(e){ return ''; } }
  function salvaNome(n){ try { localStorage.setItem(KEY_NOME, n); } catch(e){} }
  function pagina(){ var p = (location.pathname.split('/').pop() || 'index.html'); return p.replace(/\.html$/, ''); }

  var CSS = ''
    + '#rq-btn{position:fixed;left:10px;bottom:84px;z-index:190;width:44px;height:44px;border-radius:50%;border:1px solid #DEDAD4;background:#fff;color:#E85A00;font-size:21px;line-height:1;cursor:pointer;box-shadow:0 3px 12px rgba(0,0,0,.14);display:flex;align-items:center;justify-content:center;padding:0}'
    + '#rq-btn:hover,#rq-btn:focus-visible{background:#E85A00;color:#fff;outline:none}'
    + '#rq-ov{position:fixed;inset:0;z-index:20000;background:rgba(0,0,0,.45);display:flex;align-items:flex-start;justify-content:center;padding:6vh 14px 14px;overflow:auto;font-family:"Helvetica Neue",Arial,-apple-system,sans-serif;color:#1A1A1A}'
    + '#rq-ov .rq-card{width:100%;max-width:460px;background:#fff;border-radius:14px;padding:22px 20px;box-shadow:0 10px 40px rgba(0,0,0,.2)}'
    + '#rq-ov h2{font-size:20px;margin:0 0 4px}'
    + '#rq-ov .rq-sub{font-size:14px;color:#706C65;margin:0 0 14px}'
    + '#rq-ov label{display:block;font-size:13px;font-weight:600;color:#555;margin:14px 0 6px}'
    + '#rq-ov .rq-tipi{display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px}'
    + '#rq-ov .rq-tipi button{min-height:48px;border:1px solid #DEDAD4;background:#fff;border-radius:10px;font:600 14px inherit;color:#1A1A1A;cursor:pointer;padding:4px}'
    + '#rq-ov .rq-tipi button[aria-pressed="true"]{background:#1A1A1A;border-color:#1A1A1A;color:#fff}'
    + '#rq-ov textarea,#rq-ov input{width:100%;box-sizing:border-box;padding:12px;font-size:16px;border:1px solid #DEDAD4;border-radius:10px;font-family:inherit;outline:none}'
    + '#rq-ov textarea{min-height:120px;resize:vertical}'
    + '#rq-ov textarea:focus,#rq-ov input:focus{border-color:#E85A00}'
    + '#rq-ov .rq-riga{display:flex;gap:8px;margin-top:18px}'
    + '#rq-ov .rq-riga button{flex:1;min-height:50px;border-radius:10px;font:600 16px inherit;cursor:pointer}'
    + '#rq-ov .rq-annulla{background:#fff;border:1px solid #DEDAD4;color:#1A1A1A}'
    + '#rq-ov .rq-invia{background:#E85A00;border:0;color:#fff}'
    + '#rq-ov .rq-invia:disabled{opacity:.6}'
    + '#rq-ov .rq-msg{min-height:20px;margin-top:10px;font-size:14px;color:#B82020}'
    + '#rq-ov .rq-ok{text-align:center;padding:18px 0 6px;font-size:17px;font-weight:600;color:#1F7A35}'
    + '@media print{#rq-btn,#rq-ov{display:none!important}}';

  function esc(s){ return String(s == null ? '' : s).replace(/[&<>"]/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]; }); }

  function apri(){
    if (document.getElementById('rq-ov')) return;
    var op = operatore();
    var tipo = 'nuova';
    var ov = document.createElement('div'); ov.id = 'rq-ov';
    ov.innerHTML = '<form class="rq-card" id="rq-form" autocomplete="off">'
      + '<h2>Proponi una modifica</h2>'
      + '<p class="rq-sub">Cosa vorresti di nuovo o di diverso nel gestionale? Arriva a Gianluca questa sera.</p>'
      + '<label>Di cosa si tratta?</label>'
      + '<div class="rq-tipi" id="rq-tipi">'
      +   '<button type="button" data-t="nuova" aria-pressed="true">Funzione nuova</button>'
      +   '<button type="button" data-t="modifica" aria-pressed="false">Modifica</button>'
      +   '<button type="button" data-t="problema" aria-pressed="false">Problema</button>'
      + '</div>'
      + '<label for="rq-testo">Descrivi</label>'
      + '<textarea id="rq-testo" maxlength="2000" placeholder="Es. nella lista schede vorrei vedere anche il telefono del cliente"></textarea>'
      + (op ? '' : '<label for="rq-nome">Il tuo nome</label><input id="rq-nome" maxlength="40" value="' + esc(nomeSalvato()) + '">')
      + '<div class="rq-msg" id="rq-msg"></div>'
      + '<div class="rq-riga"><button type="button" class="rq-annulla" id="rq-annulla">Annulla</button>'
      + '<button type="submit" class="rq-invia" id="rq-invia">Invia</button></div>'
      + '</form>';
    document.body.appendChild(ov);
    var $ = function(id){ return document.getElementById(id); };
    function chiudi(){ if (ov.parentNode) ov.parentNode.removeChild(ov); }
    ov.addEventListener('click', function(e){ if (e.target === ov) chiudi(); });
    $('rq-annulla').addEventListener('click', chiudi);
    $('rq-tipi').addEventListener('click', function(e){
      var b = e.target.closest('button'); if (!b) return;
      tipo = b.getAttribute('data-t');
      Array.prototype.forEach.call($('rq-tipi').children, function(x){ x.setAttribute('aria-pressed', String(x === b)); });
    });
    setTimeout(function(){ try { $('rq-testo').focus(); } catch(e){} }, 50);

    $('rq-form').addEventListener('submit', function(e){
      e.preventDefault();
      var testo = $('rq-testo').value.trim();
      var nome = op ? op.nome : ($('rq-nome').value || '').trim();
      var msg = $('rq-msg'); msg.textContent = '';
      if (testo.length < 5){ msg.textContent = 'Scrivi cosa vorresti, anche in poche parole.'; return; }
      if (!op && !nome){ msg.textContent = 'Scrivi il tuo nome.'; return; }
      var c = sb();
      if (!c){ msg.textContent = 'Collegamento non disponibile: ricarica la pagina e riprova.'; return; }
      var btn = $('rq-invia'); btn.disabled = true; btn.textContent = 'Invio…';
      c.rpc('richiesta_invia', { p_token: op ? op.token : null, p_nome: nome, p_pagina: pagina(), p_tipo: tipo, p_testo: testo })
        .then(function(r){
          var d = r && r.data;
          if (r && !r.error && d && d.ok){
            if (!op) salvaNome(nome);
            $('rq-form').innerHTML = '<div class="rq-ok">Inviata. Grazie!</div>';
            setTimeout(chiudi, 1400);
          } else {
            btn.disabled = false; btn.textContent = 'Invia';
            msg.textContent = (d && d.errore) || 'Invio non riuscito: controlla la connessione e riprova.';
          }
        }, function(){
          btn.disabled = false; btn.textContent = 'Invia';
          msg.textContent = 'Invio non riuscito: controlla la connessione e riprova.';
        });
    });
  }

  function monta(){
    if (document.getElementById('rq-btn')) return;
    var st = document.createElement('style'); st.id = 'rq-css'; st.textContent = CSS; document.head.appendChild(st);
    var b = document.createElement('button'); b.id = 'rq-btn'; b.type = 'button';
    b.title = 'Proponi una modifica'; b.setAttribute('aria-label', 'Proponi una modifica');
    b.textContent = '💡';
    b.addEventListener('click', apri);
    document.body.appendChild(b);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', monta); else monta();

  window.Richieste = { apri: apri };

  // avviso errori delle fatture elettroniche, in tutte le pagine che hanno questo pulsante (02/01/2027)
  var fa = document.createElement('script'); fa.src = 'fattura-avvisi.js?v=20270102a'; document.head.appendChild(fa);
})();
