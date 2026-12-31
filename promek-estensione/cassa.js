// Cassa Epson FP-81 II RT dell'officina: prepara i comandi, li manda una volta sola e legge la risposta.
// Sequenza di vendita e annullo provata sulla cassa il 31/12/2026 (documenti 2268-0001 e 2268-0002).
// Regola: dopo un invio dall'esito incerto NON si rimanda mai da soli; decide una persona guardando il foglietto.
var CASSA = { url:'http://192.168.1.145/cgi-bin/fpmate.cgi?devid=local_printer&timeout=20000', matricola:'99MEX088395', attesa:30000 };

function cassaTesto(t, max){
  t = String(t == null ? '' : t).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();
  return t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function cassaCent(n){ return Math.round((Number(n) || 0) * 100); }
function cassaEuro(n){ return (cassaCent(n) / 100).toFixed(2).replace('.', ','); }

// Pagamenti: tipo e indice della guida Epson. Carta con indice 1, come fa oggi ProMEK (con indice 0 sarebbe «non riscosso»).
// Il bonifico nella guida non c'è: va tra gli elettronici con un indice suo. Da confermare col commercialista.
var CASSA_PAG = { carta:['CARTA', 2, 1], contanti:['CONTANTI', 0, 0], assegno:['ASSEGNO', 1, 0], bonifico:['BONIFICO', 2, 3] };
// job = { righe:[{descrizione, qty, prezzo}], acconti:[{descrizione, importo}], sconto, totale, pag:{carta, contanti, assegno, bonifico}, testa:[...] }
// prezzi IVA compresa, reparto 1 = 22%; totale = righe - acconti già scontrinati - sconto
function cassaXmlVendita(job){
  var righe = job.righe || [], acconti = job.acconti || [], pag = job.pag || {}, tot = cassaCent(job.totale), sconto = cassaCent(job.sconto);
  if(!righe.length || tot <= 0 || sconto < 0) throw new Error('dati dello scontrino non validi');
  var somma = 0;
  var corpo = righe.map(function(r){
    var q = Math.round((Number(r.qty) || 0) * 1000), p = cassaCent(r.prezzo), d = cassaTesto(r.descrizione, 30);
    if(q <= 0 || p <= 0 || !d) throw new Error('riga non valida');
    somma += Math.round(q * p / 1000 + 1e-6);
    return '<printRecItem operator="1" description="' + d + '" quantity="' + String(q / 1000).replace('.', ',') + '" unitPrice="' + cassaEuro(p / 100) + '" department="1" justification="1" />';
  }).join('');
  corpo += acconti.map(function(a){
    var i = cassaCent(a.importo); if(i <= 0) throw new Error('acconto non valido');
    somma -= i;
    return '<printRecItemAdjustment operator="1" adjustmentType="10" description="' + cassaTesto(a.descrizione, 30) + '" amount="' + cassaEuro(a.importo) + '" department="1" justification="1" />';
  }).join('');
  if(somma - sconto !== tot) throw new Error('le righe non danno il totale');
  var incassi = 0, pagamenti = Object.keys(pag).map(function(k){
    var i = cassaCent(pag[k]), m = CASSA_PAG[k]; if(i === 0) return '';
    if(!m || i < 0) throw new Error('pagamento non valido');
    incassi += i;
    return '<printRecTotal operator="1" description="' + m[0] + '" payment="' + cassaEuro(pag[k]) + '" paymentType="' + m[1] + '" index="' + m[2] + '" justification="1" />';
  }).join('');
  if(incassi !== tot) throw new Error('i pagamenti non danno il totale');
  return '<printerFiscalReceipt><beginFiscalReceipt operator="1" />' +
    (job.testa || []).slice(0, 3).map(function(t){ t = cassaTesto(t, 38); return t ? '<printRecMessage operator="1" message="' + t + '" messageType="4" />' : ''; }).join('') +
    corpo +
    (sconto > 0 ? '<printRecSubtotalAdjustment operator="1" adjustmentType="1" description="SCONTO" amount="' + cassaEuro(job.sconto) + '" justification="1" />' : '') +
    pagamenti +
    '<endFiscalReceipt operator="1" /></printerFiscalReceipt>';
}
// job = { numero:'2268-0001', data:'2026-12-31', totale }
function cassaXmlAnnullo(job){
  var n = /^(\d{1,4})-(\d{1,4})$/.exec(job.numero || ''), d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(job.data || '');
  if(!n || !d) throw new Error('numero o data dello scontrino non validi');
  return '<printerFiscalReceipt><printRecMessage operator="1" message="VOID ' + n[1].padStart(4, '0') + ' ' + n[2].padStart(4, '0') + ' ' + d[3] + d[2] + d[1] + ' ' + CASSA.matricola + '" messageType="4" /></printerFiscalReceipt>';
}

function cassaLeggi(x){
  var tag = function(t){ var m = new RegExp('<' + t + '>([^<]*)</' + t + '>').exec(x); return m ? m[1].trim() : ''; };
  var att = function(a){ var m = new RegExp('<response[^>]*\\s' + a + '="([^"]*)"').exec(x); return m ? m[1] : ''; };
  var g = tag('fiscalReceiptDate').split('/'), z = tag('zRepNumber'), n = tag('fiscalReceiptNumber'), ora = tag('fiscalReceiptTime').split(':');
  return { riuscito: att('success') === 'true', codice: att('code'), stato: att('status'), fpStatus: tag('fpStatus') || tag('printerStatus'), matricola: tag('serialNumber'),
    numero: z && Number(n) > 0 ? z.padStart(4, '0') + '-' + n.padStart(4, '0') : '', importo: tag('fiscalReceiptAmount').replace(/\./g, '').replace(',', '.'),
    data: g.length === 3 ? g[2] + '-' + g[1].padStart(2, '0') + '-' + g[0].padStart(2, '0') : '', ora: ora.length > 1 ? ora[0].padStart(2, '0') + ':' + ora[1].padStart(2, '0') : '' };
}
async function cassaManda(corpo){
  var stop = new AbortController(), t = setTimeout(function(){ stop.abort(); }, CASSA.attesa);
  try {
    var r = await fetch(CASSA.url, { method:'POST', signal:stop.signal, headers:{ 'Content-Type':'text/xml; charset=utf-8' },
      body:'<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body>' + corpo + '</s:Body></s:Envelope>' });
    if(!r.ok) throw new Error('HTTP ' + r.status);
    return await r.text();
  } finally { clearTimeout(t); }
}
async function cassaStato(){
  try {
    var s = cassaLeggi(await cassaManda('<printerCommand><queryPrinterStatus operator="1" statusType="0" /></printerCommand>'));
    return s.riuscito && s.fpStatus === '00110' ? { pronta:true } : { pronta:false, errore:'La cassa risponde ma non è pronta (stato ' + (s.fpStatus || s.codice || '?') + '): controlla carta, coperchio e scontrini lasciati aperti.' };
  } catch(e){ return { pronta:false, errore:'La cassa non risponde: controlla che sia accesa e che questo PC sia nella rete dell’officina.' }; }
}

// Esiti possibili: { inviato:false, errore } = di sicuro non stampato; { inviato:true, ok:true, numero, data, ora } = fatto;
// { inviato:true, ok:false, errore } = da controllare a mano. L'esito resta in memoria sotto job.chiave: la stessa chiave non si manda due volte.
var _cassaInCorso = false;
async function cassaLavora(tipo, job, memoria){
  if(!job || !job.chiave) return { inviato:false, errore:'richiesta senza chiave' };
  if(_cassaInCorso) return { inviato:false, errore:'La cassa sta già stampando un altro scontrino: riprova tra qualche secondo.' };
  _cassaInCorso = true;
  try {
    var prima = await memoria.leggi(job.chiave);
    if(prima) return prima;
    var xml;
    try { xml = tipo === 'annullo' ? cassaXmlAnnullo(job) : cassaXmlVendita(job); } catch(e){ return { inviato:false, errore:'Scontrino non mandato: ' + e.message }; }
    var st = await cassaStato();
    if(!st.pronta) return { inviato:false, errore:st.errore };
    await memoria.scrivi(job.chiave, { inviato:true, ok:false, errore:'Mandato alla cassa, risposta non arrivata.' });
    var esito, grezzo = '';
    try {
      grezzo = await cassaManda(xml);
      var r = cassaLeggi(grezzo);
      if(!r.riuscito) esito = { inviato:true, ok:false, errore:'La cassa ha segnalato un errore (' + (r.codice || '?') + ', stato ' + (r.stato || '?') + ').' };
      else if(!r.numero || !r.data || r.matricola !== CASSA.matricola || cassaCent(r.importo) !== cassaCent(job.totale)) esito = { inviato:true, ok:false, errore:'La risposta della cassa non corrisponde: numero ' + (r.numero || '?') + ', importo ' + (r.importo || '?') + '.' };
      else esito = { inviato:true, ok:true, numero:r.numero, data:r.data, ora:r.ora, importo:Number(r.importo) };
    } catch(e){ esito = { inviato:true, ok:false, errore:'La cassa non ha risposto in tempo.' }; }
    esito.grezzo = grezzo.slice(0, 3000); esito.ts = Date.now();
    await memoria.scrivi(job.chiave, esito);
    return esito;
  } finally { _cassaInCorso = false; }
}
if(typeof module !== 'undefined') module.exports = { CASSA:CASSA, cassaXmlVendita:cassaXmlVendita, cassaXmlAnnullo:cassaXmlAnnullo, cassaLeggi:cassaLeggi, cassaLavora:cassaLavora, cassaStato:cassaStato };
