/* ELENCO DEI LAVORI, uno per riga — Paghera Auto (29/12/2026)
   Usato in ingresso.html (lavori da fare) e interventi.html (lavori fatti).
   const L = ListaLavori(contenitore, { segnaposto, su: funzione chiamata a ogni cambio });
   L.imposta({ fissi: [{ id, testo, sel }], righe: ['…'] })   fissi = lavori già sulla scheda, da spuntare; righe = scritti qui
   L.testi() → lavori spuntati + righe scritte (compresa quella ancora nel campo)
   La virgola divide: "tagliando, freni" diventa due righe (non nei decimali: 4,5). */
(function(){
  var CSS = '.ll{display:flex;flex-direction:column;gap:8px}'
    + '.ll-r{display:flex;align-items:center;gap:10px;min-height:48px;padding:6px 6px 6px 12px;border:1px solid #DEDAD4;border-radius:10px;background:#FFF;font-size:16px;color:#1A1A1A;text-align:left;width:100%;font-family:inherit}'
    + '.ll-r>span:nth-child(2){flex:1;min-width:0;overflow-wrap:anywhere}'
    + '.ll-r .ll-n{flex:none;min-width:18px;color:#706C65;font-size:14px;font-variant-numeric:tabular-nums}'
    + '.ll-r .ll-q{width:26px;height:26px;flex:none;border:2px solid #706C65;border-radius:7px;display:flex;align-items:center;justify-content:center;color:#FFF;font-size:17px;font-weight:800;line-height:1}'
    + '.ll-r[aria-checked="true"]{background:#E6F5EB;border-color:transparent} .ll-r[aria-checked="true"] .ll-q{background:#1F7A35;border-color:#1F7A35}'
    + '.ll-r .ll-x{flex:none;min-height:40px;padding:0 12px;border:0;background:transparent;color:#706C65;font:600 13px inherit;font-family:inherit;text-decoration:underline;cursor:pointer}'
    + '.ll-a{display:flex;gap:8px} .ll-a input{flex:1;min-width:0} .ll-a button{flex:none;min-height:48px;padding:0 16px;border:0;border-radius:10px;background:#1A1A1A;color:#FFF;font-size:15px;font-weight:600;font-family:inherit;cursor:pointer}';
  function dividi(t){ return String(t || '').split(/\s*[\n;]\s*|\s*,(?!\d)\s*/).map(function(x){ return x.trim().slice(0, 200); }).filter(function(x){ return x.length >= 2; }); }
  window.ListaLavori = function(box, opz){
    opz = opz || {};
    if (!document.getElementById('ll-css')){ var s = document.createElement('style'); s.id = 'll-css'; s.textContent = CSS; document.head.appendChild(s); }
    var fissi = [], righe = [];
    box.classList.add('ll'); box.textContent = '';
    var elenco = document.createElement('div'); elenco.className = 'll';
    var riga = document.createElement('div'); riga.className = 'll-a';
    var campo = document.createElement('input'); campo.type = 'text'; campo.maxLength = 200; campo.autocomplete = 'off'; campo.enterKeyHint = 'enter';
    campo.placeholder = opz.segnaposto || 'Scrivi un lavoro'; campo.setAttribute('aria-label', opz.etichetta || 'Lavoro da aggiungere');
    var piu = document.createElement('button'); piu.type = 'button'; piu.textContent = 'Aggiungi';
    riga.appendChild(campo); riga.appendChild(piu); box.appendChild(elenco); box.appendChild(riga);
    function span(c, t){ var e = document.createElement('span'); if (c) e.className = c; e.textContent = t; return e; }
    function disegna(){
      elenco.textContent = ''; elenco.style.display = fissi.length + righe.length ? '' : 'none';
      fissi.forEach(function(f, i){
        var b = document.createElement('button'); b.type = 'button'; b.className = 'll-r'; b.style.cursor = 'pointer'; b.setAttribute('role', 'checkbox'); b.setAttribute('aria-checked', String(!!f.sel)); b.dataset.f = i;
        b.appendChild(span('ll-q', f.sel ? '✓' : '')); b.appendChild(span('', f.testo)); elenco.appendChild(b);
      });
      righe.forEach(function(t, i){
        var d = document.createElement('div'); d.className = 'll-r'; d.appendChild(span('ll-n', opz.spunte ? '✓' : (i + 1) + '.')); d.appendChild(span('', t));
        var x = document.createElement('button'); x.type = 'button'; x.className = 'll-x'; x.textContent = 'Togli'; x.dataset.x = i; x.setAttribute('aria-label', 'Togli ' + t); d.appendChild(x); elenco.appendChild(d);
      });
    }
    function cambiato(){ disegna(); if (opz.su) opz.su(); }
    function metti(testo){
      dividi(testo).forEach(function(t){
        var u = t.toLowerCase(), f = fissi.find(function(x){ return x.testo.toLowerCase() === u; });
        if (f) f.sel = true; else if (!righe.some(function(x){ return x.toLowerCase() === u; })) righe.push(t);
      });
    }
    function aggiungi(){ if (campo.value.trim().length < 2){ campo.focus(); return; } metti(campo.value); campo.value = ''; cambiato(); campo.focus(); }
    piu.addEventListener('click', aggiungi);
    campo.addEventListener('keydown', function(ev){ if (ev.key === 'Enter'){ ev.preventDefault(); aggiungi(); } });
    elenco.addEventListener('click', function(ev){
      var x = ev.target.closest('[data-x]'), f = ev.target.closest('[data-f]');
      if (x){ righe.splice(Number(x.dataset.x), 1); cambiato(); }
      else if (f){ var i = f.dataset.f; fissi[i].sel = !fissi[i].sel; cambiato(); var b = elenco.querySelector('[data-f="' + i + '"]'); if (b) b.focus(); }
    });
    disegna();
    var L = {
      imposta: function(o){ o = o || {}; fissi = (o.fissi || []).map(function(f){ return { id: f.id, testo: f.testo, sel: !!f.sel }; }); righe = []; if (!o.tieni) campo.value = ''; (o.righe || []).forEach(metti); disegna(); },
      chiudi: function(){ if (campo.value.trim().length >= 2){ metti(campo.value); campo.value = ''; cambiato(); } },   // quello rimasto nel campo conta
      testi: function(){ L.chiudi(); return fissi.filter(function(f){ return f.sel; }).map(function(f){ return f.testo; }).concat(righe); },
      fissi: function(){ return fissi.slice(); }, righe: function(){ return righe.slice(); }, dividi: dividi
    };
    return L;
  };
})();
