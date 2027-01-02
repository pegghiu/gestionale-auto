/* ============================================================
   NUOVA FATTURA dalla lista fatture (Gianluca, 31/12/2026)
   Noleggio (-N), vendite con IVA esposta (-V), vendite a margine (-C)
   e officina senza scheda si scrivono a mano da fatture.html.
   Le fatture officina non hanno suffisso (Gianluca, 01/01/2027): 364, non 364-F. «F» è solo la sigla interna.
   Quelle di una scheda e le Ayvens (-L) nascono dalla scheda. Qui si salvano solo BOZZE: nessun numero
   (numero_base 0) e nessun invio: numero e invio li fa fattura-invio.js dalla lista. Una fattura scartata, o con il numero ma
   non partita, si riapre per correggerla: numero, serie e data restano i suoi.
   Note di credito (TD04): serie unica -NC, per fatture di tutte le serie, da una fattura della lista
   (opz.storna) oppure a mano con numero e data della fattura di ProMEK.
   Dai file veri di ProMEK (Gianluca, 02/01/2027: 361, 139-N, 79-C, 255-V): pagamento, scadenza e righe di vendita si
   preparano da soli secondo la serie. Blocco: -C sempre senza IVA (N5), tutte le altre sempre con IVA 22%.
   ============================================================ */
(function(){
  function numeroDi(n, serie){ return serie === 'F' ? String(n) : n + '-' + serie; }
  var MANO = ['F', 'N', 'V', 'C'];
  var PAG = { bonifico:'Bonifico', bancomat:'Carta', contanti:'Contanti', assegno:'Assegno', riba:'RiBa' };
  var PAG_SERIE = { N:'bancomat', V:'bonifico' };       // pagamento proposto: noleggio carta, vendite con IVA bonifico
  var DESCR = { N:'NOLEGGIO VETTURA ' };
  // righe solo descrittive che si usano di solito nelle vendite (dalle fatture di ProMEK)
  var PASS = { passaggio:"SPESE DI PASSAGGIO DI PROPRIETA' COMPRESE", dini:"SPESE DI PROPRIETA' TRAMITE LEGGE DINI COMPRESE", imm:'SPESE DI IMMATRICOLAZIONE VEICOLO DI IMPORTAZIONE COMPRESE' };
  var GARANZIA = 'VETTURA VENDUTA VISTA E PIACIUTA SENZA ALCUNA FORMA DI GARANZIA NELLO STATO IN CUI SI TROVA';
  var FRASI = [PASS.passaggio, PASS.dini, PASS.imm, 'VEICOLO DI IMPORTAZIONE DA IMMATRICOLARE', GARANZIA, 'VEICOLO VENDUTO VISTO E PIACIUTO SENZA ALCUNA FORMA DI GARANZIA NELLO STATO IN CUI SI TROVA COME IN ACCORDI CON IL CLIENTE'];
  var r2 = function(n){ n = Number(n) || 0; return Math.round((n + (n >= 0 ? 1e-9 : -1e-9)) * 100) / 100; };
  function esc(s){ return String(s == null ? '' : s).replace(/[&<>"]/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]; }); }
  function eur(n){ return (Number(n) || 0).toLocaleString('it-IT', { minimumFractionDigits:2, maximumFractionDigits:2 }) + ' €'; }
  function num(t){ t = String(t == null ? '' : t).replace(/[\s€]/g, ''); if(t.indexOf(',') >= 0) t = t.replace(/\./g, '').replace(',', '.'); else if(/^[1-9]\d{0,2}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, ''); return /^\d+(\.\d+)?$/.test(t) ? Number(t) : NaN; }
  function scritto(n){ return n == null || n === '' ? '' : String(n).replace('.', ','); }
  function oggi(){ var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  // 60 giorni fine mese, come la RiBa della fattura 361 (29/12 → 28/02)
  function fineMese(data, giorni){ var p = data.split('-'), g = new Date(+p[0], +p[1] - 1, +p[2] + giorni); g = new Date(g.getFullYear(), g.getMonth() + 1, 0); return g.getFullYear() + '-' + String(g.getMonth() + 1).padStart(2, '0') + '-' + String(g.getDate()).padStart(2, '0'); }
  function nomeDi(c){ return String(c.ragione_sociale || [c.cognome, c.nome].filter(Boolean).join(' ') || '').trim(); }

  // Conti: riga arrotondata al centesimo, IVA sul totale. A margine l'IVA non si espone: il prezzo è quello finale.
  function conti(serie, righe, finale){
    var imp = r2(righe.filter(function(x){ return !x.testo; }).reduce(function(a, x){ return a + r2(x.qty * x.prezzo * (1 - (x.sconto || 0) / 100)); }, 0)), iva = serie === 'C' ? 0 : r2(imp * 0.22);
    if(finale != null && serie !== 'C' && r2(finale / 1.22) === imp) iva = r2(finale - imp);     // dalla scheda: totale uguale alla scheda, al centesimo
    return { imponibile:imp, iva:iva, totale:r2(imp + iva) };
  }

  var CSS = '#fnOver [hidden]{display:none!important}#fnOver,#fnOver *{box-sizing:border-box}#fnOver h3{margin:0;font-weight:700}#fnOver .sotto{color:#706C65;font-size:13px}' +
    '#fnOver{font:14px/1.45 "Helvetica Neue",Arial,sans-serif;color:#1A1A1A;position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:920;display:flex;align-items:flex-start;justify-content:center;padding:24px 12px;overflow:auto}' +
    '#fnOver .fin{background:#FFF;border-radius:10px;width:min(860px,100%);box-shadow:0 20px 60px rgba(0,0,0,.3)}' +
    '#fnOver .tes{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:14px 20px;border-bottom:1px solid #DEDAD4}#fnOver .tes b{font-size:17px}' +
    '#fnOver .cor{padding:18px 20px;display:flex;flex-direction:column;gap:16px}#fnOver h3{font-size:14px;margin-bottom:8px}' +
    '#fnOver .gr{display:grid;grid-template-columns:repeat(12,1fr);gap:10px}#fnOver label{display:flex;flex-direction:column;gap:4px;font-size:12px;color:#706C65;font-weight:600;min-width:0}' +
    '#fnOver input,#fnOver select{font:15px "Helvetica Neue",Arial,sans-serif;padding:8px 10px;border:1px solid #C4C0B8;border-radius:6px;background:#FFF;color:#1A1A1A;min-height:40px;width:100%}' +
    '#fnOver button{font:600 14px "Helvetica Neue",Arial,sans-serif;padding:9px 14px;border-radius:6px;border:1px solid #C4C0B8;background:#FFF;color:#1A1A1A;cursor:pointer;min-height:40px}' +
    '#fnOver button.pri{background:#E85A00;border-color:#E85A00;color:#FFF}#fnOver button:disabled{opacity:.5;cursor:default}' +
    '#fnOver .c2{grid-column:span 2}#fnOver .c3{grid-column:span 3}#fnOver .c4{grid-column:span 4}#fnOver .c5{grid-column:span 5}#fnOver .c6{grid-column:span 6}#fnOver .c8{grid-column:span 8}#fnOver .c12{grid-column:span 12}' +
    '#fnTrova{border:1px solid #DEDAD4;border-radius:6px;margin-top:6px;max-height:230px;overflow:auto}#fnTrova button{display:block;width:100%;text-align:left;border:0;border-bottom:1px solid #EEE;border-radius:0;font-weight:400}' +
    '#fnOver .rg{display:grid;grid-template-columns:1fr 70px 110px 80px 100px 40px;gap:8px;align-items:end;margin-bottom:8px}#fnOver .rg output{text-align:right;padding:10px 0;font-variant-numeric:tabular-nums}' +
    '#fnOver .no{border-radius:6px;padding:10px 12px;font-size:13px}@media(max-width:640px){#fnOver .gr>*{grid-column:span 12}#fnOver .rg{grid-template-columns:1fr 1fr 1fr;border-bottom:1px solid #DEDAD4;padding-bottom:10px}#fnOver .rg .de{grid-column:1/-1}}';
  var GIALLO = 'background:#FFF4E5;border:1px solid #F0C27A', ROSSO = 'background:#FBE9E9;border:1px solid #E3A9A9;color:#8C1D1D';

  // opz = { sb, serie:[{serie,nome}], id (bozza da riaprire), storna (id della fattura da stornare), dopo(id salvato o niente),
  //         riga (documento già pronto dalla scheda, non ancora salvato), daScheda, avviso, oggi }
  async function apri(opz){
    var sb = opz.sb, d = null, righe = [], cliente = null, sporco = false, giro = 0, timer = null, toccata = false;
    if(opz.id){
      var q = await sb.from('documenti').select('*').eq('id', opz.id).in('sdi_stato', ['non_inviata', 'scartata']).single();
      if(q.error) throw new Error('Bozza non letta: ' + q.error.message);
      d = q.data;
    }
    var numerata = !!(d && d.numero_base > 0);           // ha già il numero: si correggono solo cliente, veicolo, righe e pagamento
    var o1 = null;                                       // fattura della lista da stornare
    if(opz.storna || d && d.rif_id){
      var q1 = await sb.from('documenti').select('*').eq('id', opz.storna || d.rif_id).single();
      if(q1.error) throw new Error('Fattura da stornare non letta: ' + q1.error.message);
      o1 = q1.data;
    }
    var base = d || o1 || opz.riga;                                // da dove si copiano cliente, veicolo e righe
    var k = base && base.contenuto || {};
    if(!document.getElementById('fnCss')){ var st = document.createElement('style'); st.id = 'fnCss'; st.textContent = CSS; document.head.appendChild(st); }
    var vecchia = document.getElementById('fnOver'); if(vecchia) vecchia.remove();
    var o = document.createElement('div'); o.id = 'fnOver';
    var campo = function(id, et, cl, val, extra){ return '<label class="' + cl + '">' + et + '<input id="' + id + '" value="' + esc(val) + '" ' + (extra || '') + '></label>'; };
    var kp = d && k.pagamento || {}, kv = d && k.vendita || {};
    var scelta = function(id, et, cl, voci, val){ return '<label class="' + cl + '">' + et + '<select id="' + id + '">' + voci.map(function(x){ return '<option value="' + x[0] + '"' + (val === x[0] ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select></label>'; };
    o.innerHTML = '<div class="fin" role="dialog" aria-modal="true" aria-label="Fattura"><div class="tes"><b>' + (d ? 'Bozza di fattura' : 'Nuova fattura') + '</b><button type="button" id="fnX">Chiudi</button></div><div class="cor">' +
      '<div class="gr"><label class="c4">Documento<select id="fnTipo"><option value="TD01">Fattura</option><option value="TD04">Nota di credito</option></select></label><label class="c8"><span id="fnSerieT">Serie</span><select id="fnSerie"></select></label>' +
        campo('fnData', 'Data', 'c4', d ? d.data : oggi(), 'type="date"') +
        '<label class="c4">Pagamento<select id="fnPag"><option value="">Non indicato</option>' + Object.keys(PAG).map(function(x){ return '<option value="' + x + '">' + PAG[x] + '</option>'; }).join('') + '</select></label>' + campo('fnScad', 'Scadenza pagamento', 'c4', kp.scadenza, 'type="date"') +
        campo('fnIban', 'IBAN di Paghera Auto', 'c6', kp.iban, 'autocomplete="off"') + campo('fnAbi', 'ABI banca cliente', 'c3', kp.abi, 'inputmode="numeric" maxlength="5"') + campo('fnCab', 'CAB banca cliente', 'c3', kp.cab, 'inputmode="numeric" maxlength="5"') + '</div>' +
      '<div id="fnIva" class="no" style="font-weight:600"></div>' +
      '<div id="fnRif" hidden><h3>Fattura da stornare</h3><div class="gr">' + campo('fnRifN', 'Numero', 'c4', d ? d.rif_numero : o1 ? numeroDi(o1.numero_base, o1.serie) : '', 'placeholder="Come sulla fattura: 362, 139 -N"' + (o1 ? ' readonly' : '')) + campo('fnRifD', 'Data', 'c4', d ? d.rif_data : o1 ? o1.data : '', 'type="date"' + (o1 ? ' readonly' : '')) + '</div><div class="sotto" style="margin-top:6px">Scrivi gli importi positivi: è la nota di credito a stornarli. Per uno storno parziale togli o riduci le righe.</div></div>' +
      '<div><h3>Cliente</h3><button type="button" id="fnCambia" hidden>Cambia cliente</button><label id="fnCercaL">Cerca in anagrafica<input id="fnCerca" type="search" placeholder="Nome, partita IVA o codice fiscale" autocomplete="off"></label><div id="fnTrova" hidden></div>' +
        '<div class="gr" style="margin-top:10px">' + campo('fnNome', 'Nome o ragione sociale', 'c6', base && base.cliente_nome) + campo('fnPiva', 'Partita IVA', 'c3', base && base.cliente_piva) + campo('fnCf', 'Codice fiscale', 'c3', base && base.cliente_cf) +
        campo('fnVia', 'Indirizzo', 'c5', base && base.cliente_indirizzo) + campo('fnCap', 'CAP', 'c2', base && base.cliente_cap, 'inputmode="numeric"') + campo('fnCom', 'Comune', 'c3', base && base.cliente_citta) + campo('fnProv', 'Prov.', 'c2', base && base.cliente_provincia, 'maxlength="2"') +
        campo('fnSdi', 'Codice destinatario', 'c4', base && base.cliente_sdi, 'maxlength="7"') + campo('fnPec', 'PEC', 'c8', base && base.cliente_pec, 'type="email"') + '</div></div>' +
      '<div><h3>Veicolo</h3><div class="gr">' + campo('fnTarga', 'Targa', 'c3', base && base.veicolo_targa) + campo('fnMod', 'Marca e modello', 'c6', base && base.veicolo_modello) + campo('fnKm', 'Km', 'c3', base && base.veicolo_km, 'inputmode="numeric"') + '</div></div>' +
      '<div id="fnVend" hidden><h3>Vendita del veicolo</h3><div class="gr">' +
        scelta('fnReg', 'Il veicolo si vende', 'c6', [['', 'Scegli…'], ['iva', 'Con IVA esposta (fattura -V, IVA 22%)'], ['margine', 'A margine (fattura -C, senza IVA)']], kv.regime) + scelta('fnVt', 'Tipo', 'c3', [['AUTOVETTURA', 'Autovettura'], ['AUTOCARRO', 'Autocarro']], kv.tipo) + scelta('fnVc', 'Stato', 'c3', [['usato', 'Usato'], ['km0', 'Km 0'], ['import', 'Usato di importazione']], kv.stato) +
        scelta('fnVp', 'Passaggio', 'c4', [['passaggio', 'Passaggio compreso'], ['dini', 'Legge Dini compresa (a rivenditori)'], ['imm', 'Immatricolazione compresa'], ['', 'Non scrivere niente']], kv.passaggio) + scelta('fnVg', 'Garanzia', 'c4', [['', 'Non scrivere niente'], ['no', 'Visto e piaciuto, senza garanzia']], kv.garanzia) + campo('fnTel', 'Telaio', 'c4', kv.telaio) +
        campo('fnLordo', 'Prezzo finale concordato €', 'c4', '', 'inputmode="decimal" placeholder="Es. 17.720"') + '</div></div>' +
      '<div><h3 id="fnRigheT"></h3><div id="fnRighe"></div><button type="button" id="fnPiu">+ Aggiungi riga</button> <button type="button" id="fnPiuT">+ Riga descrittiva</button><datalist id="fnFrasi">' + FRASI.map(function(x){ return '<option value="' + esc(x) + '"></option>'; }).join('') + '</datalist></div>' +
      '<div id="fnTot" style="font-size:15px"></div><div id="fnNote"></div>' +
      '<div style="display:flex;gap:10px;flex-wrap:wrap"><button type="button" class="pri" id="fnSalva">' + (numerata ? 'Salva le correzioni' : 'Salva bozza') + '</button>' + (d && !numerata ? '<button type="button" id="fnVia2">Elimina bozza</button>' : '') + '</div>' +
      '<div class="sotto">' + (numerata ? 'Il numero e la data restano questi. Dopo aver salvato, rimandala dalla lista.' : 'La bozza non ha numero e non parte: si invia dalla lista, quando la serie è accesa.') + '</div><div id="fnMsg" role="status"></div></div></div>';
    document.body.appendChild(o);
    var $ = function(i){ return o.querySelector('#' + i); };
    cliente = k.cliente_id ? { id:k.cliente_id, tipo:k.cliente_tipo, nome:k.cliente_nome1, cognome:k.cliente_cognome } : null;
    var nota = function(){ return $('fnTipo').value === 'TD04'; };
    // fatture a mano officina, -N, -V, -C (la -L solo dalla scheda); nella nota di credito qui si sceglie la serie della fattura da stornare, il documento è -NC
    function serieAmmesse(voluta){
      var am = opz.serie.filter(function(s){ return nota() ? s.serie !== 'NC' && (!o1 || s.serie === o1.serie) : MANO.indexOf(s.serie) >= 0; });
      $('fnSerie').innerHTML = am.map(function(s){ return '<option value="' + s.serie + '">' + (s.serie === 'F' ? 'Officina (senza suffisso)' : '-' + s.serie + ' · ' + esc(s.nome)) + '</option>'; }).join('');
      $('fnSerie').value = am.some(function(s){ return s.serie === voluta; }) ? voluta : am[0].serie;
      $('fnRif').hidden = !nota(); $('fnSerieT').textContent = nota() ? 'Serie della fattura da stornare' : 'Serie'; o.querySelector('.tes b').textContent = numerata ? 'Correggi ' + numeroDi(d.numero_base, d.serie) : (d ? 'Bozza di ' : 'Nuova ') + (nota() ? 'nota di credito -NC' : 'fattura');
    }
    $('fnTipo').value = d ? d.tipo_doc : o1 || opz.scelta === 'NC' ? 'TD04' : 'TD01'; $('fnTipo').disabled = !!o1 || numerata || !!opz.daScheda;
    serieAmmesse(d && d.rif_serie || (base ? base.serie : opz.scelta || 'N')); $('fnPag').value = base && base.metodo_pagamento || ''; if(opz.daScheda){ $('fnSerie').disabled = true; if(!numerata) $('fnData').value = opz.oggi; $('fnSalva').textContent = 'Avanti: controlla e invia'; } if(numerata) ['fnSerie', 'fnData', 'fnRifN', 'fnRifD', 'fnReg'].forEach(function(i){ $(i).disabled = true; });
    righe = (k.righe || []).map(function(x){ return { testo:!!x.testo, descrizione:x.descrizione, qty:scritto(x.qty), prezzo:scritto(x.prezzo), sconto:scritto(x.sconto || ''), codice:x.codice || '', um:x.um || '' }; });
    if(!righe.length) righe = [{ descrizione:DESCR[$('fnSerie').value] || '', qty:'1', prezzo:'', sconto:'' }]; else toccata = true;
    var pagScelto = !!base, scadScelta = !!kp.scadenza, ibanMio = '';
    var vendita = function(){ return !nota() && ($('fnSerie').value === 'V' || $('fnSerie').value === 'C'); };
    var giusto = function(){ return $('fnSerie').value === 'C' ? 'margine' : 'iva'; };
    // pagamento e scadenza proposti finché non si toccano; campi che servono solo a quel pagamento
    function pagamento(){
      if(!pagScelto) $('fnPag').value = nota() ? '' : PAG_SERIE[$('fnSerie').value] || '';
      var p = $('fnPag').value, da = $('fnData').value;
      if(!scadScelta) $('fnScad').value = p && da ? (p === 'riba' ? fineMese(da, 60) : da) : '';
      if(p === 'bonifico' && !$('fnIban').value && ibanMio) $('fnIban').value = ibanMio;
      $('fnScad').parentNode.hidden = !p || nota(); $('fnIban').parentNode.hidden = p !== 'bonifico' || nota(); $('fnAbi').parentNode.hidden = $('fnCab').parentNode.hidden = p !== 'riba' || nota();
    }
    function regime(){
      var m = $('fnSerie').value === 'C', f = $('fnIva');
      $('fnVend').hidden = !vendita();
      f.textContent = m ? 'Regime del margine: questa ' + (nota() ? 'nota' : 'fattura') + ' è SENZA IVA. Il prezzo scritto è quello finale.' : 'Con IVA 22%: l’IVA è sempre esposta.';
      f.style.cssText = 'font-weight:600;' + (m ? GIALLO : 'background:#E1E9FB;border:1px solid #A9BEEB');
    }
    // righe di vendita come nelle fatture di ProMEK, finché non si toccano a mano
    function componi(){
      var s = $('fnSerie').value, lo = num($('fnLordo').value), una = righe.filter(function(x){ return !x.testo; })[0] || { descrizione:'', qty:'1', prezzo:'', sconto:'' };
      if(vendita() && $('fnLordo').value.trim() && lo > 0 && righe.filter(function(x){ return !x.testo; }).length <= 1){ una.qty = '1'; una.sconto = ''; una.prezzo = scritto(s === 'C' ? r2(lo) : r2(lo / 1.22)); }
      if(!toccata){
        var mod = $('fnMod').value.trim().toUpperCase(), tg = $('fnTarga').value.toUpperCase().replace(/\s/g, ''), tel = $('fnTel').value.trim().toUpperCase(), testi = [];
        if(vendita()){
          var c = $('fnVc').value, v = $('fnVt').value;
          una.descrizione = v + ' ' + (c === 'km0' ? 'KM0' : (v === 'AUTOCARRO' ? 'USATO' : 'USATA') + (c === 'import' ? ' DI IMPORTAZIONE' : '')) + (mod ? ' ' + mod : '') + (tg ? ' TARGA: ' + tg : tel ? ' TELAIO: ' + tel : '');
          if(tg && tel) testi.push('TELAIO: ' + tel);
          if(c === 'import') testi.push('VEICOLO DI IMPORTAZIONE DA IMMATRICOLARE');
          if($('fnVp').value) testi.push(PASS[$('fnVp').value]);
          if($('fnVg').value) testi.push(GARANZIA);
        } else una.descrizione = !nota() && DESCR[s] ? DESCR[s] + mod + (tg ? ' TARGA: ' + tg : '') : '';
        righe = [una].concat(testi.map(function(x){ return { testo:true, descrizione:x }; }));
      }
      disegnaRighe();
    }
    function msg(t, stile){ $('fnMsg').innerHTML = t ? '<div class="no" style="' + (stile || ROSSO) + '">' + esc(t) + '</div>' : ''; }

    function disegnaRighe(){
      $('fnRighe').innerHTML = righe.map(function(x, i){ if(x.testo) return '<div class="rg" data-i="' + i + '"><label class="de" style="grid-column:1/-2">Riga descrittiva<input data-k="descrizione" list="fnFrasi" value="' + esc(x.descrizione) + '"></label><button type="button" data-via="' + i + '" aria-label="Togli la riga ' + (i + 1) + '" style="padding:0">×</button></div>';
        return '<div class="rg" data-i="' + i + '"><label class="de">Descrizione<input data-k="descrizione" value="' + esc(x.descrizione) + '"></label><label>Quantità<input data-k="qty" inputmode="decimal" value="' + esc(x.qty) + '"></label>' +
        '<label>Prezzo €<input data-k="prezzo" inputmode="decimal" value="' + esc(x.prezzo) + '"></label><label>Sconto %<input data-k="sconto" inputmode="decimal" value="' + esc(x.sconto) + '"></label><output></output><button type="button" data-via="' + i + '" aria-label="Togli la riga ' + (i + 1) + '" style="padding:0">×</button></div>'; }).join('');
      somma();
    }
    // righe leggibili; quelle del tutto vuote si saltano, quelle a metà danno errore
    function lette(){
      var err = [], l = [];
      righe.forEach(function(x, i){
        var q = num(x.qty), p = num(x.prezzo), s = String(x.sconto).trim() === '' ? 0 : num(x.sconto), t = String(x.descrizione).trim();
        if(x.testo){ if(t) l.push({ descrizione:t, testo:true }); return; }
        if(!t && !String(x.prezzo).trim()) return;
        if(!t || !(q > 0) || !(p >= 0) || !(s >= 0 && s <= 100)){ err.push('Riga ' + (i + 1) + ': controlla descrizione, quantità, prezzo e sconto'); return; }
        l.push(Object.assign({ descrizione:t, qty:q, prezzo:p, sconto:s }, x.codice ? { codice:x.codice } : {}, x.um ? { um:x.um } : {}));
      });
      return { righe:l, errori:err };
    }
    function comeCliente(){ var c = cliente || {}, v = function(i){ return $(i).value.trim(); };
      // nome e cognome separati valgono solo se il nome non è stato cambiato a mano
      var stesso = c.nome && c.cognome && [c.cognome + ' ' + c.nome, c.nome + ' ' + c.cognome].map(function(x){ return x.trim().toUpperCase(); }).indexOf(v('fnNome').toUpperCase()) >= 0;
      return { tipo:v('fnPiva') ? 'b2b' : 'b2c', nome:stesso ? c.nome : '', cognome:stesso ? c.cognome : '', ragione_sociale:v('fnNome'), piva:v('fnPiva'), cf:v('fnCf'), indirizzo:v('fnVia'), cap:v('fnCap'), comune:v('fnCom'), provincia:v('fnProv'), codice_sdi:v('fnSdi'), pec:v('fnPec') }; }
    function somma(){
      regime(); pagamento();
      var s = $('fnSerie').value, l = lette(), c = conti(s, l.righe, nota() ? null : k.finale);
      $('fnRigheT').textContent = s === 'C' ? 'Righe (prezzo finale, IVA non esposta)' : 'Righe (prezzi senza IVA)';
      o.querySelectorAll('.rg').forEach(function(el, i){ var x = righe[i]; if(x.testo) return; var t = num(x.qty) * num(x.prezzo) * (1 - (num(x.sconto) || 0) / 100); el.querySelector('output').textContent = isFinite(t) ? eur(r2(t)) : ''; });
      $('fnTot').innerHTML = s === 'C' ? 'Totale <b>' + eur(c.totale) + '</b>' : 'Imponibile <b>' + eur(c.imponibile) + '</b> · IVA 22% <b>' + eur(c.iva) + '</b> · Totale <b style="font-size:18px">' + eur(c.totale) + '</b>';
      // stessi controlli del file per lo SdI: qui avvisano soltanto, la bozza si salva comunque
      var e = window.FatturaXml.genera({ ricambi:l.righe.map(function(x){ return { testo:x.testo, codice:'', descrizione:x.descrizione, qty:x.qty, prezzo:x.prezzo, sconto:x.sconto }; }), margine:s === 'C', totale:c.totale, iva:c.iva, arrotonda:!nota() && k.finale != null && Math.abs(k.finale - c.totale) < 0.005 ? c.totale : null }, comeCliente(), { numero:numeroDi(1, nota() ? 'NC' : s), data:$('fnData').value, progressivo:'00001', veicolo:{}, pagamento:nota() ? '' : { bancomat:'carta' }[$('fnPag').value] || $('fnPag').value, scadenza:$('fnPag').value ? $('fnScad').value : '', iban:$('fnIban').value, abi:$('fnAbi').value, cab:$('fnCab').value, nota:nota() ? { numero:$('fnRifN').value.trim(), data:$('fnRifD').value } : null });
      var manca = l.errori.concat(vendita() && !$('fnReg').value ? ['Scegli se il veicolo si vende con IVA o a margine'] : [], e.errori, e.avvisi.filter(function(x){ return /IBAN|ABI/.test(x); })).filter(function(x, i, a){ return a.indexOf(x) === i; });
      if(opz.avviso) manca.unshift(opz.avviso);
      if(!nota() && k.finale != null && Math.abs(k.finale - c.totale) >= 0.005) manca.push('La fattura fa ' + eur(c.totale) + ' ma la scheda ' + eur(k.finale));
      if(nota() && o1 && c.totale > Number(o1.totale) + 0.01) manca.push('La nota di credito supera il totale della fattura (' + eur(o1.totale) + ')');
      var priv = !nota() && !$('fnPiva').value.trim() && l.righe.some(function(x){ return x.testo && /garanzia/i.test(x.descrizione) && /senza|esclu/i.test(x.descrizione); });
      if(priv) manca.push('Cliente privato: la garanzia di legge sull’usato non si può escludere con una frase in fattura');
      $('fnNote').innerHTML = manca.length ? '<div class="no" style="' + GIALLO + '"><b>Prima dell’invio servirà:</b><br>' + manca.map(function(x){ return '• ' + esc(x); }).join('<br>') + '</div>' : '';
      return { lette:l, conti:c };
    }
    if(toccata) disegnaRighe(); else componi();

    o.addEventListener('input', function(ev){
      var t = ev.target; if(t.id === 'fnCerca'){ cerca(t.value); return; }
      sporco = true; $('fnX').textContent = 'Chiudi'; msg('');
      if(t.dataset.k){ righe[+t.closest('.rg').dataset.i][t.dataset.k] = t.value; if(t.dataset.k === 'descrizione') toccata = true; }
      if(t.id === 'fnTipo') serieAmmesse($('fnSerie').value);
      if(t.id === 'fnPag'){ pagScelto = true; scadScelta = false; } if(t.id === 'fnScad') scadScelta = true;
      // regime e serie vanno sempre insieme: la scelta sposta la serie; se si cambia la serie a mano, il regime va riscelto
      if(t.id === 'fnReg' && t.value) $('fnSerie').value = t.value === 'margine' ? 'C' : 'V';
      if((t.id === 'fnSerie' || t.id === 'fnTipo') && $('fnReg').value && $('fnReg').value !== giusto()) $('fnReg').value = '';
      if(t.id === 'fnVc' && t.value === 'import') $('fnVp').value = 'imm'; else if(t.id === 'fnVc' && $('fnVp').value === 'imm') $('fnVp').value = 'passaggio';
      if(['fnTipo', 'fnSerie', 'fnReg', 'fnMod', 'fnTarga', 'fnTel', 'fnVt', 'fnVc', 'fnVp', 'fnVg', 'fnLordo'].indexOf(t.id) >= 0){ componi(); return; }
      somma();
    });
    $('fnRighe').addEventListener('click', function(ev){ var b = ev.target.closest('[data-via]'); if(!b) return; righe.splice(+b.dataset.via, 1); if(!righe.length) righe.push({ descrizione:'', qty:'1', prezzo:'', sconto:'' }); sporco = toccata = true; disegnaRighe(); });
    $('fnPiu').onclick = function(){ righe.push({ descrizione:'', qty:'1', prezzo:'', sconto:'' }); toccata = true; disegnaRighe(); $('fnRighe').lastElementChild.querySelector('input').focus(); };
    $('fnPiuT').onclick = function(){ righe.push({ testo:true, descrizione:'' }); sporco = toccata = true; disegnaRighe(); $('fnRighe').lastElementChild.querySelector('input').focus(); };
    $('fnX').onclick = function(){ if(sporco && this.textContent === 'Chiudi'){ this.textContent = 'Chiudi senza salvare?'; return; } o.remove(); };

    function cerca(testo){
      clearTimeout(timer); var io = ++giro, w = String(testo).replace(/[,()%*_"'\\]/g, ' ').trim().split(/\s+/).filter(Boolean).slice(0, 5);
      if(w.join('').length < 2){ $('fnTrova').hidden = true; return; }
      timer = setTimeout(async function(){
        var q = sb.from('clienti').select('id,tipo,ragione_sociale,nome,cognome,piva,cf,indirizzo,cap,comune,provincia,codice_sdi,pec');
        w.forEach(function(p){ q = q.or(['ragione_sociale', 'cognome', 'nome', 'piva', 'cf'].map(function(c){ return c + '.ilike.%' + p + '%'; }).join(',')); });
        var r = await q.order('ragione_sociale').limit(20); if(io !== giro) return;
        var box = $('fnTrova'); box.hidden = false;
        if(r.error || !r.data.length){ box.innerHTML = '<div style="padding:10px">' + (r.error ? 'Ricerca non riuscita: ' + esc(r.error.message) : 'Nessun cliente trovato: scrivi i dati qui sotto.') + '</div>'; return; }
        box.innerHTML = r.data.map(function(c, i){ return '<button type="button" data-c="' + i + '"><b>' + esc(nomeDi(c)) + '</b> <span style="color:#706C65">' + esc([c.comune, c.piva || c.cf].filter(Boolean).join(' · ')) + '</span></button>'; }).join('');
        box.onclick = function(ev){ var b = ev.target.closest('[data-c]'); if(!b) return; var c = r.data[+b.dataset.c]; cliente = c; sporco = true;
          [['fnNome', nomeDi(c)], ['fnPiva', c.piva], ['fnCf', c.cf], ['fnVia', c.indirizzo], ['fnCap', window.FatturaXml.cap(c.cap)], ['fnCom', c.comune], ['fnProv', c.provincia], ['fnSdi', c.codice_sdi], ['fnPec', c.pec]].forEach(function(x){ $(x[0]).value = x[1] || ''; });
          box.hidden = true; $('fnCerca').value = ''; somma(); };
      }, 250);
    }

    $('fnSalva').onclick = async function(){
      var x = somma(), v = function(i){ return $(i).value.trim() || null; }, km = parseInt(String($('fnKm').value).replace(/\D/g, ''), 10);
      if(x.lette.errori.length){ msg(x.lette.errori.join('. ')); return; }
      if(!v('fnNome')){ msg('Scrivi almeno il nome del cliente.'); $('fnNome').focus(); return; }
      if(!v('fnData')){ msg('Manca la data.'); return; }
      if(vendita() && $('fnReg').value && $('fnReg').value !== giusto()){ msg('Serie e regime non vanno d’accordo: a margine = -C senza IVA, con IVA esposta = -V.'); return; }
      if($('fnPag').value === 'bonifico' && !nota() && v('fnIban') && !window.FatturaXml.ibanOk(v('fnIban'))){ msg('L’IBAN non è giusto: ricontrollalo.'); $('fnIban').focus(); return; }
      if(nota() && (!v('fnRifN') || !v('fnRifD'))){ msg('Scrivi numero e data della fattura da stornare.'); return; }
      if(nota() && o1 && x.conti.totale > Number(o1.totale) + 0.01){ msg('La nota di credito supera il totale della fattura (' + eur(o1.totale) + ').'); return; }
      var riga = { tipo_doc:$('fnTipo').value, rif_id:nota() && o1 ? o1.id : null, rif_numero:nota() ? v('fnRifN') : null, rif_data:nota() ? v('fnRifD') : null, rif_serie:nota() ? $('fnSerie').value : null, serie:nota() ? 'NC' : $('fnSerie').value, data:v('fnData'), metodo_pagamento:$('fnPag').value || null, cliente_nome:v('fnNome'), cliente_piva:v('fnPiva'), cliente_cf:v('fnCf'), cliente_indirizzo:v('fnVia'), cliente_cap:v('fnCap'), cliente_citta:v('fnCom'),
        cliente_provincia:v('fnProv'), cliente_sdi:v('fnSdi'), cliente_pec:v('fnPec'), veicolo_targa:v('fnTarga') && v('fnTarga').toUpperCase().replace(/\s/g, ''), veicolo_modello:v('fnMod'), veicolo_km:isFinite(km) ? km : null,
        imponibile:x.conti.imponibile, iva:x.conti.iva, totale:x.conti.totale,
        contenuto:{ righe:x.lette.righe, cliente_id:cliente && cliente.id || null, cliente_tipo:cliente && cliente.tipo || null, cliente_nome1:cliente && cliente.nome || null, cliente_cognome:cliente && cliente.cognome || null,
          pagamento:!nota() && $('fnPag').value ? { scadenza:v('fnScad'), iban:$('fnPag').value === 'bonifico' && v('fnIban') ? v('fnIban').toUpperCase().replace(/\s/g, '') : null, abi:$('fnPag').value === 'riba' ? v('fnAbi') : null, cab:$('fnPag').value === 'riba' ? v('fnCab') : null } : null,
          vendita:vendita() ? { regime:v('fnReg'), tipo:v('fnVt'), stato:v('fnVc'), passaggio:$('fnVp').value, garanzia:$('fnVg').value, telaio:v('fnTel') } : null } };
      this.disabled = true; msg('');
      var r;
      try {
        if(numerata) ['tipo_doc', 'rif_id', 'rif_numero', 'rif_data', 'rif_serie', 'serie', 'data'].forEach(function(c){ delete riga[c]; });
        if(d || opz.riga) riga.contenuto = Object.assign({}, k, riga.contenuto);
        if(!d && opz.riga) riga.scheda_id = opz.riga.scheda_id;
        if(d) r = await sb.from('documenti').update(riga).eq('id', d.id).eq('numero_base', d.numero_base).in('sdi_stato', ['non_inviata', 'scartata']).select('id');
        else r = await sb.from('documenti').insert(Object.assign({ numero:'BOZZA-' + crypto.randomUUID(), numero_base:0, tipo:'fattura', stato:'bozza', sdi_stato:'non_inviata' }, riga)).select('id');
      } catch(e){ r = { error:e }; }
      this.disabled = false;
      if(r.error || !r.data || !r.data.length){ msg('Bozza non salvata: ' + (r.error && r.error.message || 'non è più una bozza, aggiorna la pagina')); return; }
      // il primo IBAN scritto si ricorda per le fatture dopo
      if(!ibanMio && riga.contenuto.pagamento && riga.contenuto.pagamento.iban) try { await sb.from('fatture_impostazioni').insert({ chiave:'iban', valore:riga.contenuto.pagamento.iban }); } catch(e){}
      o.remove(); opz.dopo(r.data[0].id);
    };
    if(d && !numerata) $('fnVia2').onclick = async function(){
      if(this.textContent === 'Elimina bozza'){ this.textContent = 'Confermi? Si elimina la bozza'; return; }
      this.disabled = true;
      var r = await sb.from('documenti').delete().eq('id', d.id).eq('numero_base', 0).select('id');
      if(r.error || !r.data.length){ this.disabled = false; msg('Bozza non eliminata: ' + (r.error && r.error.message || 'aggiorna la pagina')); return; }
      o.remove(); opz.dopo();
    };
    // cliente già compilato: niente ricerca in vista (Gianluca, 02/01/2027); in uno storno il cliente è quello della fattura
    var gia = !!(base && base.cliente_nome && (base.cliente_piva || base.cliente_cf));
    $('fnCercaL').hidden = gia; $('fnCambia').hidden = !gia || !!o1;
    $('fnCambia').onclick = function(){ this.hidden = true; $('fnCercaL').hidden = false; $('fnCerca').focus(); };
    (gia ? $('fnX') : $('fnCerca')).focus();
    sb.from('fatture_impostazioni').select('valore').eq('chiave', 'iban').maybeSingle().then(function(r){ if(r.data && r.data.valore){ ibanMio = r.data.valore; somma(); } }, function(){});
  }
  window.FatturaNuova = { apri:apri, conti:conti, numero:numeroDi };
})();
