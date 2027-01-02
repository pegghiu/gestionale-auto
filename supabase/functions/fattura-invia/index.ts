// Invio VERO delle fatture elettroniche con Openapi (01/01/2027).
// Senza il segreto OPENAPI_TOKEN non parte niente; la serie deve essere accesa in fatture_serie.
// Il numero lo dà prima il database (fattura_numera): qui si controlla che il file corrisponda alla riga.
// Un solo invio alla volta: la riga passa a «in_invio» prima della chiamata. Se la risposta è incerta ci resta
// e non si rimanda da sola: una fattura doppia è peggio di una da verificare.
const BASE = "https://sdi.openapi.it";
const PIVA = "02630620207", TRASMITTENTE = "10442360961", CF_FINTO = "RSSMRA80A01H501U";
const CORS = { "Access-Control-Allow-Origin": "https://pegghiu.github.io", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const risposta = (dati: unknown, status = 200) => new Response(JSON.stringify(dati), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const no = (errore: string, altro = {}) => risposta({ ok: false, errore, ...altro });

function db(req: Request) {
  const url = Deno.env.get("SUPABASE_URL") + "/rest/v1/";
  const headers = { apikey: Deno.env.get("SUPABASE_ANON_KEY")!, Authorization: req.headers.get("Authorization") || "", "Content-Type": "application/json", Prefer: "return=representation" };
  return async (metodo: string, percorso: string, corpo?: unknown) => {
    const r = await fetch(url + percorso, { method: metodo, headers, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
    if (!r.ok) throw new Error("database " + r.status);
    return await r.json();
  };
}
async function openapi(token: string, metodo: string, percorso: string, xml?: string) {
  const headers: Record<string, string> = { Authorization: "Bearer " + token, Accept: "application/json" };
  if (xml) headers["Content-Type"] = "application/xml";
  const r = await fetch(BASE + percorso, { method: metodo, headers, body: xml, redirect: "error", signal: AbortSignal.timeout(40000) });
  const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = null; }
  return { http: r.status, dati: d, testo: t.slice(0, 1000) };
}
const campo = (xml: string, nome: string) => (xml.match(new RegExp("<" + nome + ">([^<]*)</" + nome + ">")) || [])[1] || "";
const numeroDi = (d: any) => d.serie === "F" ? String(d.numero_base) : d.numero_base + "-" + d.serie;
const oggi = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });

function controlla(d: any, xml: string) {
  const gen = (xml.match(/<DatiGeneraliDocumento>.*?<\/DatiGeneraliDocumento>/s) || [""])[0];
  const mitt = (xml.match(/<CedentePrestatore>.*?<\/CedentePrestatore>/s) || [""])[0], cli = (xml.match(/<CessionarioCommittente>.*?<\/CessionarioCommittente>/s) || [""])[0];
  if (campo(gen, "Numero") !== numeroDi(d)) return "numero";
  if (campo(gen, "Data") !== d.data) return "data";
  if (campo(gen, "TipoDocumento") !== (d.tipo_doc || "TD01")) return "tipo di documento";
  if (Math.abs(Number(campo(gen, "ImportoTotaleDocumento")) - Number(d.totale)) > 0.001 || !(Number(d.totale) > 0)) return "totale";
  if (campo(mitt, "IdCodice") !== PIVA) return "azienda";
  if (campo(xml, "IdCodice") !== TRASMITTENTE) return "trasmittente";
  // blocco margine / IVA (Gianluca, 02/01/2027): -C e le note su -C sempre N5 senza IVA, tutto il resto sempre 22%
  const margine = (d.serie === "NC" ? d.rif_serie : d.serie) === "C";
  const aliquote = [...xml.matchAll(/<AliquotaIVA>([^<]*)<\/AliquotaIVA>/g)].map((m) => Number(m[1])), nature = [...xml.matchAll(/<Natura>([^<]*)<\/Natura>/g)].map((m) => m[1]);
  const imposte = [...xml.matchAll(/<Imposta>([^<]*)<\/Imposta>/g)].reduce((a, m) => a + Number(m[1]), 0);
  if (!aliquote.length || (margine ? aliquote.some((a) => a !== 0) || nature.length !== aliquote.length || nature.some((n) => n !== "N5") || imposte !== 0 || Number(d.iva) !== 0
    : aliquote.some((a) => a !== 22) || nature.length > 0 || !(imposte > 0) || Math.abs(imposte - Number(d.iva)) > 0.02)) return margine ? "fattura a margine con IVA" : "fattura senza IVA fuori dal margine";
  if ((d.tipo_doc || "TD01") === "TD01" && (d.serie === "V" || d.serie === "C") && d.contenuto?.vendita?.regime !== (margine ? "margine" : "iva")) return "regime del veicolo non scelto o diverso dalla serie";
  const piva = String(d.cliente_piva || "").toUpperCase().replace(/[\s.]/g, "").replace(/^IT(?=\d{11}$)/, ""), cf = String(d.cliente_cf || "").toUpperCase().replace(/\s/g, "");
  if (campo(cli, "IdCodice") !== piva || campo(cli, "CodiceFiscale") !== cf || cf === CF_FINTO) return "cliente";
  return "";
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return risposta({ ok: false, errore: "Solo POST" }, 405);
  try {
    const q = db(req);
    if ((await q("POST", "rpc/ufficio_completo", {})) !== true) return risposta({ ok: false, errore: "Non autorizzato" }, 403);
    const b = await req.json(), id = String(b.id || "");
    if (!/^[0-9a-f-]{36}$/.test(id)) return no("Fattura non indicata");
    const token = Deno.env.get("OPENAPI_TOKEN");
    if (!token) return no("L'invio vero non è ancora acceso: manca il token di Openapi");
    const d = (await q("GET", "documenti?select=*&tipo=eq.fattura&id=eq." + id))[0];
    if (!d || d.stato === "annullato") return no("Fattura non trovata");
    const daInviare = ["non_inviata", "scartata"].includes(d.sdi_stato || "non_inviata");

    if (b.azione === "pronto" || b.azione === "invia") {
      const s = (await q("GET", "fatture_serie?select=attiva&serie=eq." + encodeURIComponent(d.serie || "")))[0];
      if (!s || !s.attiva) return no("Questa serie non è ancora accesa nel gestionale");
      if (!daInviare) return no("Questa fattura è già partita");
      const giorni = Math.round((Date.parse(oggi()) - Date.parse(d.data)) / 864e5);
      if (giorni < 0) return no("La data della fattura è futura");
      if (giorni > 12 && d.sdi_stato !== "scartata") return no("La fattura ha più di 12 giorni: controlla la data con il commercialista");
      if (b.azione === "pronto") return risposta({ ok: true });
    }

    if (b.azione === "invia") {
      const xml = String(b.xml || "");
      if (!(d.numero_base > 0)) return no("La fattura non ha ancora il numero");
      const diverso = controlla(d, xml);
      if (diverso) return no("Il file non corrisponde alla fattura salvata (" + diverso + "). Ricarica la pagina e riprova");
      const prima = d.sdi_stato || "non_inviata", storia = Array.isArray(d.sdi_messaggi) ? d.sdi_messaggi : [], ora = new Date().toISOString();
      const presa = await q("PATCH", "documenti?id=eq." + id + "&numero_base=eq." + d.numero_base + "&sdi_stato=eq." + prima,
        { sdi_stato: "in_invio", sdi_data_invio: ora, sdi_messaggi: [...storia, { quando: ora, cosa: "invio", xml }] });
      if (!presa.length) return no("Questa fattura la sta già inviando qualcun altro");
      const voce = (x: unknown) => [...presa[0].sdi_messaggi, { quando: new Date().toISOString(), ...(x as object) }];
      let r;
      try { r = await openapi(token, "POST", "/invoices_signature_legal_storage", xml); }
      catch (_e) { return no("Openapi non ha risposto: non si sa se la fattura è partita. NON rimandarla, va verificata su Openapi", { incerto: true }); }
      const uuid = r.dati?.data?.uuid;
      if (r.http >= 200 && r.http < 300 && uuid) {
        try {
          await q("PATCH", "documenti?id=eq." + id, { sdi_stato: "inviata", sdi_id_trasmissione: uuid, stato: "emesso", emesso_at: new Date().toISOString(), sdi_messaggi: voce({ cosa: "accettata da Openapi", uuid }) });
        } catch (_e) { return no("Fattura partita (codice " + uuid + ") ma non segnata nel gestionale: NON rimandarla", { incerto: true, uuid }); }
        return risposta({ ok: true, uuid, numero: numeroDi(d) });
      }
      if (r.http >= 400 && r.http < 500 && r.http !== 408) {
        const perche = r.http === 402 ? "credito Openapi esaurito o canone non pagato" : String(r.dati?.message || "errore " + r.http).slice(0, 300);
        await q("PATCH", "documenti?id=eq." + id, { sdi_stato: prima, sdi_messaggi: voce({ cosa: "rifiutata da Openapi", http: r.http, testo: r.testo }) });
        return no("Non partita: " + perche + ". Il numero resta di questa fattura, correggi e rimanda");
      }
      return no("Risposta incerta di Openapi (" + r.http + "): NON rimandarla, va verificata su Openapi", { incerto: true });
    }

    if (b.azione === "esito") {
      if (!d.sdi_id_trasmissione || d.sdi_stato !== "inviata") return risposta({ ok: true, stato: d.sdi_stato });
      const n = await openapi(token, "GET", "/invoices_notifications/" + encodeURIComponent(d.sdi_id_trasmissione));
      if (n.http !== 200) return no("Esito non letto (" + n.http + ")");
      const l = (Array.isArray(n.dati?.data) ? n.dati.data : []), tipi = l.map((x: any) => String(x?.type || x?.notification_type || "").toUpperCase());
      const nuovo = tipi.includes("NS") ? "scartata" : tipi.includes("RC") ? "consegnata" : tipi.includes("MC") ? "mancata_consegna" : "";
      if (!nuovo) return risposta({ ok: true, stato: "inviata", sconosciute: l.length ? tipi : undefined });
      const storia = Array.isArray(d.sdi_messaggi) ? d.sdi_messaggi : [];
      await q("PATCH", "documenti?id=eq." + id + "&sdi_stato=eq.inviata", { sdi_stato: nuovo, sdi_data_esito: new Date().toISOString(), sdi_messaggi: [...storia, { quando: new Date().toISOString(), cosa: "esito " + nuovo, notifiche: l }] });
      return risposta({ ok: true, stato: nuovo });
    }
    return no("Azione non prevista");
  } catch (e) { return risposta({ ok: false, errore: "Errore: " + ((e as Error)?.message || "sconosciuto") + ". Ricarica la pagina e guarda lo stato prima di riprovare" }, 502); }
});
