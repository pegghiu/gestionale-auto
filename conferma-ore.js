/* ============================================================
   CONFERMA ORE — Paghera Auto (scheda.html)
   Tasto "⏱ Conferma ore" nella barra in basso della scheda: l'ufficio fissa le ore FATTURATE
   e le confronta con le ore SEGNATE dai ragazzi (rapportini attivi della scheda).
   La differenza (segnate − fatturate), divisa tra le persone in proporzione alle ore segnate,
   finisce nella tabella ore_conferme e da lì nel rapporto di rendimento (rendimento.html),
   da valutare con i dipendenti.
   File separato apposta: in scheda.html c'è solo la riga <script src="conferma-ore.js"></script>.
   Usa le variabili globali della scheda: SL (scheda aperta) e _sb (client Supabase).
   ============================================================ */
(function(){
  if (typeof SL === 'undefined' || typeof _sb === 'undefined') return;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
  const h = n => String(r2(n)).replace('.', ',');
  const avviso = (msg, tipo) => { if (typeof toast === 'function') toast(msg, tipo || ''); };

  const css = document.createElement('style');
  css.textContent = '#co-ov{position:fixed;inset:0;z-index:900;background:rgba(0,0,0,.45);display:flex;align-items:flex-start;justify-content:center;padding:8vh 16px 16px;overflow:auto}'
    + '#co-ov .co-box{width:min(560px,100%);background:#FFF;border-radius:10px;padding:20px;display:flex;flex-direction:column;gap:14px;box-shadow:0 20px 60px rgba(0,0,0,.3);font-size:15px}'
    + '#co-ov h3{font-size:18px;margin:0}'
    + '#co-ov .co-grid{display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px}'
    + '#co-ov label{display:block;font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:#706C65;font-weight:600;margin-bottom:4px}'
    + '#co-ov input,#co-ov textarea{width:100%;font:inherit;border:1px solid #DEDAD4;border-radius:8px;padding:10px 12px;outline:none}'
    + '#co-ov input:focus,#co-ov textarea:focus{border-color:#E85A00}'
    + '#co-ov .co-num{font-size:22px;font-weight:800;text-align:center;font-variant-numeric:tabular-nums}'
    + '#co-ov input[readonly]{background:#F6F4F0;color:#706C65}'
    + '#co-ov table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}'
    + '#co-ov th,#co-ov td{padding:6px 8px;border-bottom:1px solid #DEDAD4;text-align:right}'
    + '#co-ov th:first-child,#co-ov td:first-child{text-align:left}'
    + '#co-ov th{font-size:11px;letter-spacing:.05em;text-transform:uppercase;color:#706C65}'
    + '#co-ov .co-nota{color:#706C65;font-size:13px}'
    + '#co-ov .co-btn{display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap}'
    + '#co-ov button{font:inherit;font-weight:600;border-radius:8px;min-height:42px;padding:0 16px;cursor:pointer;border:1px solid #DEDAD4;background:#FFF}'
    + '#co-ov .co-ok{background:#E85A00;border-color:#E85A00;color:#FFF}'
    + '#co-ov button:disabled{opacity:.5;cursor:default}';
  document.head.appendChild(css);

  // ---- tasto nella barra in basso ----
  const dopo = document.getElementById('btnChiudiFattura');
  if (!dopo || document.getElementById('btnConfermaOre')) return;
  const btn = document.createElement('button');
  btn.id = 'btnConfermaOre'; btn.type = 'button'; btn.className = 'btn btn-s'; btn.textContent = '⏱ Conferma ore';
  dopo.parentNode.insertBefore(btn, dopo);

  let conferma = null;
  function etichetta(){
    if (!conferma){ btn.textContent = '⏱ Conferma ore'; btn.title = 'Fissa le ore fatturate e confrontale con quelle segnate'; return; }
    const d = r2(conferma.differenza);
    btn.textContent = '✓ Ore confermate' + (d > 0 ? ' (' + h(d) + ' h in più segnate)' : '');
    btn.title = 'Segnate ' + h(conferma.segnate) + ' h · fatturate ' + h(conferma.fatturate) + ' h';
  }
  async function leggi(){
    if (!SL.id) return;
    const r = await _sb.from('ore_conferme').select('*').eq('scheda_id', SL.id).maybeSingle();
    conferma = r.error ? null : r.data; etichetta();
  }
  // la scheda viene caricata dopo l'avvio della pagina: aspetto che abbia l'id
  let giri = 0; const attesa = setInterval(() => { if (SL.id || ++giri > 40){ clearInterval(attesa); leggi(); } }, 500);

  // quote: la differenza si divide in proporzione alle ore segnate da ciascuno
  function quote(persone, differenza){
    const tot = persone.reduce((a, p) => a + p.ore, 0);
    return persone.map(p => ({ operatore: p.operatore, ore: r2(p.ore), quota: tot > 0 && differenza > 0 ? r2(differenza * p.ore / tot) : 0 }));
  }

  btn.addEventListener('click', async () => {
    if (!SL.id){ avviso('Salva la scheda prima di confermare le ore.', 'err'); return; }
    btn.disabled = true;
    const r = await _sb.from('rapportini_giornalieri').select('ore, stato_sync').eq('scheda_id', SL.id);
    btn.disabled = false;
    if (r.error){ avviso('Ore non disponibili. Controlla la connessione.', 'err'); return; }
    const per = {};
    (r.data || []).filter(g => g.stato_sync !== 'annullato').forEach(g => (g.ore || []).forEach(o => { const n = o.operatore || '—'; per[n] = (per[n] || 0) + (parseFloat(o.ore) || 0); }));
    const persone = Object.keys(per).map(n => ({ operatore: n, ore: r2(per[n]) })).filter(p => p.ore > 0).sort((a, b) => b.ore - a.ore);
    const segnate = r2(persone.reduce((a, p) => a + p.ore, 0));
    const rip = SL.riepilogo_override && SL.riepilogo_override.manodopera_ore != null ? r2(SL.riepilogo_override.manodopera_ore) : null;
    const partenza = conferma ? r2(conferma.fatturate) : (rip != null ? rip : segnate);

    const ov = document.createElement('div'); ov.id = 'co-ov';
    ov.innerHTML = '<form class="co-box" autocomplete="off">'
      + '<h3>Conferma ore — scheda ' + esc(SL.numero || '') + '</h3>'
      + '<div class="co-grid">'
      + '<div><label>Ore segnate</label><input class="co-num" readonly value="' + h(segnate) + '"></div>'
      + '<div><label for="co-fatt">Ore fatturate</label><input class="co-num" id="co-fatt" inputmode="decimal" value="' + h(partenza) + '"></div>'
      + '<div><label>Differenza</label><input class="co-num" id="co-diff" readonly></div></div>'
      + '<div class="co-nota">' + (rip != null ? 'Nel riepilogo della scheda la manodopera è di ' + h(rip) + ' h. ' : '') + 'Le ore dello stagista sono già contate al 30%.</div>'
      + '<table><thead><tr><th>Chi ha lavorato</th><th>Ore segnate</th><th>Ore in più</th></tr></thead><tbody id="co-righe"></tbody></table>'
      + '<div><label for="co-motivo">Motivo della differenza</label><textarea id="co-motivo" rows="2" maxlength="500" placeholder="Es. diagnosi più lunga del previsto, lavoro rifatto, tempo non addebitabile al cliente">' + esc(conferma ? conferma.motivo : (SL.motivazione_rettifica || '')) + '</textarea></div>'
      + '<div class="co-nota">La differenza va nel rapporto di rendimento del mese, divisa tra le persone in proporzione alle ore segnate.</div>'
      + '<div class="co-btn">' + (conferma ? '<button type="button" id="co-via" style="margin-right:auto;color:#B82020">Togli la conferma</button>' : '') + '<button type="button" id="co-x">Annulla</button><button type="submit" class="co-ok" id="co-ok">Conferma ore</button></div></form>';
    document.body.appendChild(ov);
    const $ = id => document.getElementById(id);
    const fatt = () => { const v = parseFloat(String($('co-fatt').value).replace(',', '.')); return isNaN(v) || v < 0 ? null : r2(v); };
    function ridisegna(){
      const f = fatt(), d = f == null ? 0 : r2(segnate - f);
      $('co-diff').value = f == null ? '—' : (d > 0 ? '+' : '') + h(d);
      $('co-diff').style.color = d > 0 ? '#B82020' : d < 0 ? '#1F7A35' : '#706C65';
      $('co-righe').innerHTML = quote(persone, d).map(p => '<tr><td>' + esc(p.operatore) + '</td><td>' + h(p.ore) + '</td><td>' + (p.quota ? '<b>' + h(p.quota) + '</b>' : '·') + '</td></tr>').join('')
        || '<tr><td colspan="3" style="text-align:center;color:#706C65">Nessuna ora segnata su questa scheda</td></tr>';
    }
    $('co-fatt').addEventListener('input', ridisegna); ridisegna();
    const chiudi = () => ov.remove();
    $('co-x').addEventListener('click', chiudi);
    if ($('co-via')) $('co-via').addEventListener('click', async () => {
      if (!window.confirm('Togliere la conferma delle ore di questa scheda? Sparisce anche dal rapporto di rendimento.')) return;
      const d = await _sb.from('ore_conferme').delete().eq('scheda_id', SL.id);
      if (d.error){ avviso('Operazione non riuscita.', 'err'); return; }
      conferma = null; etichetta(); chiudi(); avviso('Conferma ore tolta.', 'ok');
    });
    ov.querySelector('form').addEventListener('submit', async ev => {
      ev.preventDefault();
      const f = fatt(), motivo = $('co-motivo').value.trim();
      if (f == null){ avviso('Scrivi le ore fatturate.', 'err'); $('co-fatt').focus(); return; }
      const d = r2(segnate - f);
      if (d > 0 && motivo.length < 3){ avviso('Scrivi il motivo della differenza.', 'err'); $('co-motivo').focus(); return; }
      $('co-ok').disabled = true;
      let chi = '';
      try { const u = await _sb.auth.getUser(); chi = (u.data && u.data.user && u.data.user.email) || ''; } catch(e){}
      const riga = { scheda_id: SL.id, segnate, fatturate: f, differenza: d, persone: quote(persone, d), motivo, confermato_at: new Date().toISOString(), confermato_da: chi };
      // una nuova conferma con ore diverse va rivalutata con il dipendente
      if (!conferma || r2(conferma.differenza) !== d){ riga.valutata = false; riga.valutata_at = null; }
      const s = await _sb.from('ore_conferme').upsert(riga).select().single();
      $('co-ok').disabled = false;
      if (s.error){ avviso('Conferma non salvata: ' + (s.error.message || 'errore'), 'err'); return; }
      conferma = s.data; etichetta(); chiudi();
      // Gianluca, 31/12/2026: le ore confermate diventano le ore della riga MANODOPERA del riepilogo (importo = ore × tariffa)
      let agg = false;
      try { if (typeof modRiepilogo === 'function' && (rip == null || rip !== f)){ modRiepilogo('md', 'ore', f); agg = true; } } catch(e){ console.warn('conferma ore → riepilogo:', e); }
      avviso((agg ? 'Manodopera della scheda portata a ' + h(f) + ' h. ' : '') + (d > 0 ? 'Ore confermate: ' + h(d) + ' h in più segnate, nel rapporto di rendimento.' : 'Ore confermate.'), 'ok');
    });
    $('co-fatt').focus(); $('co-fatt').select();
  });
})();
