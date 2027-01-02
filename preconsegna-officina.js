// Avanzamento della preconsegna ricavato dalle schede dell'officina, anche ancora aperte (chiesto da Gianluca il 02/01/2027).
// Confronta i lavori aperti della preconsegna con quello che i ragazzi hanno scritto nelle schede dello stesso veicolo.
// Non scrive niente: dice soltanto quali lavori risultano fatti («fatto»), quali sono dubbi («forse») e da quale scheda.
// Nel dubbio resta aperto: lato diverso = niente; lato non scritto, o solo una parte del lavoro = «forse».
const PreOff = (function(){
  const pulita = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const testo = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/['’.]/g, ' ').replace(/\s+/g, ' ').trim();

  // ── Stesso veicolo: targa uguale, oppure ultime cifre del telaio (almeno 5) ──
  const coda = t => { const p = pulita(t); return /^\d{5,}$/.test(p) ? p.slice(-6) : ''; };
  function stesso(pre, scheda){
    const a = pulita(pre), b = pulita(scheda); if (!a || !b) return false;
    return a === b || (!!coda(a) && b.endsWith(coda(a)));
  }

  // ── Testo di un rapportino: solo il lavoro fatto, senza quello che resta ──
  function fatto(note){
    const n = String(note || '');
    if (/^Ricambi DDT/i.test(n) || /^Form senza dettagli/i.test(n)) return '';
    return n.replace(/#M-[0-9A-F]{8}/gi, '').replace(/\[ore vere:[^\]]*\]/gi, '').replace(/(—\s*)?DA CONCLUDERE\b[\s\S]*$/i, '').replace(/(—\s*)?LAVORO CONCLUSO\s*$/i, '').trim();
  }

  // ── Lati: dx/sx e ant/post ──
  const LATI = [['DX', /\b(DX|DESTR[AOIE])\b/], ['SX', /\b(SX|SINISTR[AOIE])\b/], ['ANT', /\b(ANT|ANTE|ANTERIOR[EI])\b/], ['POST', /\b(POST|POSTERIOR[EI])\b/]];
  const lati = t => LATI.filter(l => l[1].test(t)).map(l => l[0]);
  const COPPIE = [['DX', 'SX'], ['ANT', 'POST']];
  function confrontaLati(voce, lavoro){            // 2 = va bene, 1 = non scritto, 0 = lato diverso
    let r = 2;
    COPPIE.forEach(c => { const v = c.filter(x => voce.includes(x)), l = c.filter(x => lavoro.includes(x));
      if (!v.length) return;
      if (!l.length) r = Math.min(r, 1); else if (!v.some(x => l.includes(x))) r = 0; else if (v.some(x => !l.includes(x))) r = Math.min(r, 1); });
    return r;
  }

  // ── Lavori riconosciuti: come sono scritti in preconsegna (v) e nelle schede (l) ──
  const TAGL = /TAGLIANDO|\bOLIO ?\+|TUTTI I FILTRI/;
  const REGOLE = [
    { v:t => TAGL.test(t), l:/TAGLIANDO|FILTRO OLIO|OLIO E FILTRO|\bOLIO MOTORE|TUTTI I FILTRI/ },
    { v:t => TAGL.test(t) && /ANTI?POLLI/.test(t), l:/ANTI?POLLI|ABITACOLO|TUTTI I FILTRI/ },
    { v:t => TAGL.test(t) && /\bARIA\b/.test(t), l:/FILTRO ARIA|\bARIA\b(?! CONDIZ)|TUTTI I FILTRI/ },
    { v:t => TAGL.test(t) && /CANDELE/.test(t), l:/CANDELE\b/ },
    { v:t => /DISTRIBUZIONE|\bCATENA\b/.test(t), l:/DISTRIBUZIONE|\bCATENA\b/ },
    { v:t => /\bPAST(IGLIE)?\b/.test(t), l:/\bPAST(IGLIE)?\b/, lati:true },
    { v:t => /\bDISCHI\b/.test(t), l:/\bDISCHI\b/, lati:true },
    { v:t => /\bSPRUZZINI\b/.test(t), l:/SPRUZZIN/ },
    { v:t => /\bTERGI/.test(t) && !/SPRUZZINI/.test(t), l:/\bTERGI|\bSPAZZOLE\b/, lati:true },
    { v:t => /ANTENNA/.test(t), l:/ANTENNA/ },
    { v:t => /FRECCIA SPECCHI/.test(t), l:/FRECCIA (DELLO )?SPECCHI/, lati:true },
    { v:t => /CALOTTA SPECCHI/.test(t), l:/CALOTTA/, lati:true },
    { v:t => /SPECCHI/.test(t) && !/FRECCIA|CALOTTA/.test(t), l:/(?<!FRECCIA |FRECCIA DELLO |CALOTTA )SPECCHI/, lati:true },
    { v:t => /\bFANAL|\bFAR[OI]\b/.test(t), l:/\bFANAL|\bFAR[OI]\b/, lati:true },
    { v:t => /CLIMA NON VA|NON VA CLIMA|COMPRESSORE/.test(t), l:/COMPRESSORE/, mezzo:/CLIMA/ },
    { v:t => /CARICA CLIMA|CONTROLLO CLIMA/.test(t), l:/(CARICA|RICARICA|CONTROLLO)( DEL| GAS)? CLIMA/, mezzo:/CLIMA/ },
    { v:t => /CASSETTO/.test(t), l:/CASSETTO/, lati:true },
    { v:t => /SERRATURA/.test(t), l:/SERRATURA/, lati:true },
    { v:t => /CILINDRETTO/.test(t), l:/CILINDRETTO|NOTTOLINO/, lati:true },
    { v:t => /TELECOMANDO/.test(t), l:/TELECOMANDO/ },
    { v:t => /ALZAVETRO/.test(t), l:/ALZAVETRO|ALZACRISTALL/, lati:true },
    { v:t => /PULSANTIERA/.test(t), l:/PULSANTIERA/, lati:true },
    { v:t => /AD ?BLUE/.test(t), l:/(SERBATOIO|ERRORE|ESCLUS\w*|POMPA|AGGIORNAMENTO).{0,20}AD ?BLUE|AD ?BLUE OFF/, mezzo:/AD ?BLUE/ },
    { v:t => /FRENO A MANO/.test(t), l:/FRENO A MANO/ },
    { v:t => /BIELLETT/.test(t), l:/BIELLETT/, lati:true },
    { v:t => /GIUNT[OI]\b/.test(t), l:/GIUNT[OI]\b|SEMIASS[EI]/, lati:true },
    { v:t => /BATTERIA/.test(t), l:/BATTERIA/ },
    { v:t => /(SOSTITUI\w*|SOST|CAMBI\w*) GOMM|GOMM\w* (ANT\w* |POST\w* )?(DX |SX )?(SOSTITUI|LISC|ERNIA)/.test(t), l:/(SOSTITU\w*|MONTA\w*|CAMBI\w*)( \w+){0,2} GOMM/, mezzo:/GOMM/, lati:true },
    { v:t => /GIRARE GOMM|BILANCIARE GOMM/.test(t), l:/(GIRA\w*|INVER\w*|BILANCIA\w*)( \w+){0,2} (GOMM|RUOT)/ },
    { v:t => /CARRUCOLA/.test(t), l:/CARRUCOLA/ },
    { v:t => /KIT GONFIAGGIO/.test(t), l:/KIT GONFIAGGIO/ },
    { v:t => /RUOTA (DI )?SCORTA/.test(t) && !/CARRUCOLA/.test(t), l:/RUOTA (DI )?SCORTA/ },
    { v:t => /\bCRIC\b/.test(t), l:/\bCRIC\b/ },
    { v:t => /AZZERAMENTO SERVICE|CARTELLINO/.test(t), l:/AZZERAMENTO|\bSERVICE\b|CARTELLINO/ },
    { v:t => /LINGUA CRUSCOTTO/.test(t), l:/LINGUA/ },
    { v:t => /\bCONSOLE\b/.test(t), l:/\bCONSOLE\b/ },
    { v:t => /MOSTRINE/.test(t), l:/MOSTRIN/ }
  ];
  // il lavoro è nominato ma non fatto: «manca specchio», «da ordinare», «controllo …» non valgono come eseguito
  const NEGA = /(\bMANCA\w*|\bDA (FARE|ORDINARE|SOSTITUIRE|CAMBIARE|CONTROLLARE|MONTARE)|\bORDINAT\w*|\bNON|\bSENZA|\bVERIFICA\w*|\bPREVENTIVO)( \w+){0,2} ?$/;
  const DOPO = /^\w*( (DX|SX|ANT|POST|\w+OR[EI]|DESTR\w|SINISTR\w))* (DA (FARE|ORDINARE|SOSTITUIRE|CAMBIARE|MONTARE)|ORDINAT\w*|IN ARRIVO|NON )/;
  function punteggio(reg, re, voce, lav){
    let meglio = 0;
    for (const m of lav.matchAll(new RegExp(re.source, 'g'))) {
      const prima = lav.slice(0, m.index).split(/[,;—\n]/).pop(), dopo = lav.slice(m.index + m[0].length);
      if (NEGA.test(prima) || DOPO.test(dopo)) { meglio = Math.max(meglio, 1); continue; }
      // il lato si cerca nelle tre parole dopo (e dentro la stessa voce, separata da virgole)
      const vicino = dopo.split(/[,;—+\n]/)[0].split(' ').slice(0, 4).join(' ');
      meglio = Math.max(meglio, reg.lati ? confrontaLati(lati(voce), lati(m[0] + ' ' + vicino)) : 2);
    }
    return meglio;
  }

  // lavori: [{ testo, data, chi, numero, id, altro }] → null, oppure { esito:'fatto'|'forse', da:lavoro }
  function voce(nota, lavori){
    const t = testo(String(nota || '').replace(/,?\s*📋\s*Verificare in ufficio/g, ''));
    if (!t || /^VERIFICA\b|GIA ?' ?FATTO/.test(t)) return null;
    const reg = REGOLE.filter(r => r.v(t)); if (!reg.length) return null;
    let min = 2, qualcosa = false, da = null;
    reg.forEach(r => {
      let best = 0, chi = null;
      lavori.forEach(l => {
        let p = punteggio(r, r.l, t, testo(l.testo));
        if (!p && r.mezzo && r.mezzo.test(testo(l.testo))) p = 1;
        if (p === 2 && l.altro) p = 1;                       // scheda di un cliente, non delle vendite: da guardare
        if (p > best || (p && p === best && String(l.data) > String(chi.data))) { best = p; chi = l; }
      });
      min = Math.min(min, best); if (best) { qualcosa = true; if (!da || String(chi.data) > String(da.data)) da = chi; }
    });
    return qualcosa ? { esito:min === 2 ? 'fatto' : 'forse', da } : null;
  }

  // ── Letture: una funzione del database, uguale per ufficio e venditori (senza prezzi; ai venditori solo le schede delle vendite) ──
  async function leggi(sb){ const r = await sb.rpc('preconsegna_lavori_officina'); if (r.error) throw r.error; return { schede:(r.data && r.data.schede) || [], righe:(r.data && r.data.righe) || [] }; }

  const aperta = s => s.stato !== 'prova' && !s.tipo && ['bozza', 'aperta'].includes(s.stato);
  // tutto quello che l'officina ha fatto su un veicolo, dal più recente
  function veicolo(targa, off){
    const schede = off.schede.filter(s => stesso(targa, s.targa)).sort((a, b) => String(b.data).localeCompare(String(a.data))), lavori = [];
    schede.forEach(s => {
      const base = { numero:s.numero, id:s.id, aperta:aperta(s), altro:!!s.altro };
      off.righe.filter(r => r.scheda_id === s.id).forEach(r => { const t = fatto(r.note); if (t) lavori.push(Object.assign({ testo:t, data:r.data, chi:r.tecnico || '' }, base)); });
      (s.spunte || []).filter(l => l.fatto).forEach(l => { if (!lavori.some(x => x.id === s.id && testo(x.testo).includes(testo(l.testo)))) lavori.push(Object.assign({ testo:l.testo, data:s.data, chi:l.fatto_da || '' }, base)); });
    });
    lavori.sort((a, b) => String(b.data).localeCompare(String(a.data)));
    return { schede, lavori, aperte:schede.filter(aperta), dentro:schede.some(s => s.dentro) };
  }
  const rif = e => 'scheda ' + e.da.numero + ' del ' + String(e.da.data || '').slice(5, 10).split('-').reverse().join('/');
  return { rif, pulita, stesso, fatto, voce, leggi, veicolo, aperta };
})();
if (typeof module !== 'undefined') module.exports = PreOff;
