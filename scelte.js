/* Avviso in cima a menu e schede: ore o ricambi arrivati per una scheda chiusa da poco (si decide in scelta.html) */
(async function(){
  try {
    if (typeof _sb === 'undefined') return;
    const s = await _sb.auth.getSession();
    if (!s.data || !s.data.session) return;
    const { data, error } = await _sb.rpc('scelte_elenco');
    if (error || !Array.isArray(data) || !data.length) return;
    const a = document.createElement('a');
    a.href = 'scelta.html';
    a.textContent = '⚠️ ' + (data.length === 1 ? 'Ore o ricambi arrivati per la scheda chiusa ' + data[0].chiusa.numero + ' (' + data[0].targa + ')' : data.length + ' schede chiuse con ore o ricambi nuovi') + ': decidi →';
    a.style.cssText = 'display:block;background:#FFF3D6;color:#5A3B00;border-bottom:1px solid #E5C36C;padding:12px 20px;font:700 15px Arial,sans-serif;text-decoration:none;text-align:center';
    document.body.prepend(a);
  } catch(e){ console.warn('scelte:', e); }
})();
