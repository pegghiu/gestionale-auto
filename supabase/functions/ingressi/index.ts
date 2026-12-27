// ========================================================================
// ingressi — v2
// Supabase Edge Function del registro "Veicoli in officina" (ingresso.html).
//
//   • la pagina → body { action:'leggi', token?, immagine } :
//       riceve la foto (JPEG in base64, già rimpicciolita dal telefono) di una targa, di un numero di telaio
//       o di un libretto, la salva nel deposito privato "ingressi" e la legge con l'API Anthropic.
//       Risponde { ok, tipo, targa, telaio, modello, motore, kw, immatricolazione, foto } ;
//       i campi non letti sono '' e si scrivono a mano.
//       Chi chiama: operatore dell'officina (token di operatore.js) oppure ufficio (login del gestionale).
//   • pg_cron ogni 15 minuti nel tardo pomeriggio (lun-ven) → body { action:'giro' } :
//       notifica sul telefono "giro piazzale da fare" se oggi nessuno l'ha ancora fatto
//       (chi e quando lo decide _ing_giro_da_avvisare()), e toglie le foto più vecchie di 120 giorni.
//
// La chiave ANTHROPIC_API_KEY è un segreto del progetto (la stessa di extract-ddt): non passa mai dal browser.
// ========================================================================
import { createClient } from 'jsr:@supabase/supabase-js@2'
import webpush from 'npm:web-push@3.6.7'

const CONTATTO = 'mailto:officina.paghera@gmail.com'
const PAGINA = 'https://pegghiu.github.io/gestionale-auto/ingresso.html'
const MODELLO = 'claude-sonnet-4-6'   // lo stesso modello che già legge i DDT (extract-ddt)
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
}
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

// ---- chi sta chiamando: operatore (token) oppure utente del gestionale (login) ----
async function chi(supabase: any, req: Request, token: unknown): Promise<string | null> {
  if (typeof token === 'string' && token) {
    const { data, error } = await supabase.rpc('_ing_op_token', { p_token: token })
    return error || !data ? null : String(data)
  }
  const jwt = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '')
  if (!jwt) return null
  const { data, error } = await supabase.auth.getUser(jwt)
  return error || !data?.user ? null : 'Ufficio'
}

// ---- lettura della foto: targa, numero di telaio oppure libretto ----
type Letto = { tipo: string; targa: string; telaio: string; modello: string; motore: string; kw: string; immatricolazione: string; nota?: string }
const VUOTO: Letto = { tipo: '', targa: '', telaio: '', modello: '', motore: '', kw: '', immatricolazione: '' }
const DOMANDA = `La foto viene da un'officina italiana e mostra UNA di queste cose: la targa di un veicolo, il numero di telaio (VIN, 17 caratteri, punzonato o su etichetta), oppure la carta di circolazione (libretto).
Rispondi SOLO con un oggetto JSON, senza altro testo, con questi campi (stringa vuota se il dato non c'è o non si legge con sicurezza):
{"tipo":"targa|telaio|libretto|altro","targa":"","telaio":"","modello":"","motore":"","kw":"","immatricolazione":""}
- targa: solo lettere e cifre, maiuscole, senza spazi (sul libretto è il campo A).
- telaio: i 17 caratteri del VIN, maiuscoli (sul libretto campo E). Nel VIN non esistono le lettere I, O, Q.
- modello: marca e modello (libretto D.1 e D.3), es. "FIAT PANDA".
- motore: codice o tipo motore (libretto P.5), se presente.
- kw: potenza in kW (libretto P.2), solo il numero.
- immatricolazione: data di prima immatricolazione (libretto B) nel formato AAAA-MM-GG.
Non inventare: se un carattere è dubbio lascia vuoto il campo.`

async function leggiFoto(b64: string): Promise<Letto> {
  const apiKey = Deno.env.get('ANTHROPIC_API_KEY')
  if (!apiKey) return { ...VUOTO, nota: 'lettura non configurata' }
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: MODELLO, max_tokens: 300,
        messages: [{ role: 'user', content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: b64 } },
          { type: 'text', text: DOMANDA }
        ] }]
      })
    })
    if (!r.ok) return { ...VUOTO, nota: `lettura non riuscita (${r.status})` }
    const d = await r.json()
    const m = String(d?.content?.[0]?.text || '').match(/\{[\s\S]*\}/)
    if (!m) return { ...VUOTO }
    const j = JSON.parse(m[0])
    const pulito = (v: unknown) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
    const targa = pulito(j.targa), telaio = pulito(j.telaio)
    const kw = String(j.kw ?? '').replace(',', '.').replace(/[^0-9.]/g, '')
    const imm = String(j.immatricolazione ?? '').trim()
    return {
      tipo: ['targa', 'telaio', 'libretto'].includes(String(j.tipo)) ? String(j.tipo) : 'altro',
      targa: targa.length >= 4 && targa.length <= 10 ? targa : '',
      telaio: telaio.length === 17 ? telaio : '',
      modello: String(j.modello ?? '').trim().slice(0, 60),
      motore: String(j.motore ?? '').trim().slice(0, 40),
      kw: kw && parseFloat(kw) > 0 && parseFloat(kw) < 2000 ? kw : '',
      immatricolazione: /^\d{4}-\d{2}-\d{2}$/.test(imm) ? imm : ''
    }
  } catch (e) {
    return { ...VUOTO, nota: `lettura non riuscita (${String(e).slice(0, 80)})` }
  }
}

// ---- notifiche (stesso servizio del promemoria ore: chiavi in push_config) ----
async function manda(sub: any, k: { public_key: string; private_key: string }, messaggio: Record<string, unknown>): Promise<string> {
  try {
    const d = webpush.generateRequestDetails(sub, JSON.stringify(messaggio), {
      TTL: 2 * 3600, urgency: 'high',
      vapidDetails: { subject: CONTATTO, publicKey: k.public_key, privateKey: k.private_key }
    })
    const headers: Record<string, string> = {}
    for (const [h, v] of Object.entries(d.headers as Record<string, unknown>)) if (h.toLowerCase() !== 'content-length') headers[h] = String(v)
    const r = await fetch(d.endpoint, { method: d.method, headers, body: new Uint8Array(d.body as any) })
    if (r.status === 404 || r.status === 410) return 'scaduta'
    return r.ok ? 'ok' : `errore ${r.status}`
  } catch (e) {
    return `errore ${String(e).slice(0, 120)}`
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ ok: false, errore: 'Metodo non ammesso' }, 405)
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  try {
    const body = await req.json().catch(() => ({}))
    const action = String(body.action || '').toLowerCase()

    // ── foto della targa ────────────────────────────────────────────
    if (action === 'leggi') {
      const nome = await chi(supabase, req, body.token)
      if (!nome) return json({ ok: false, errore: 'SESSIONE_NON_VALIDA' }, 401)
      const b64 = String(body.immagine || '').replace(/^data:image\/jpeg;base64,/, '')
      if (b64.length < 2000 || b64.length > 2_800_000 || !/^[A-Za-z0-9+/=]+$/.test(b64.slice(0, 200))) {
        return json({ ok: false, errore: 'Foto non valida o troppo grande.' }, 400)
      }
      let bytes: Uint8Array
      try { bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0)) } catch { return json({ ok: false, errore: 'Foto non valida.' }, 400) }
      if (bytes[0] !== 0xFF || bytes[1] !== 0xD8) return json({ ok: false, errore: 'Foto non valida.' }, 400)

      const ora = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date())   // AAAA-MM-GG
      const percorso = `${ora.slice(0, 4)}/${ora.slice(5, 7)}/${crypto.randomUUID()}.jpg`
      const [salva, letta] = await Promise.all([
        supabase.storage.from('ingressi').upload(percorso, bytes, { contentType: 'image/jpeg', upsert: false }),
        leggiFoto(b64)
      ])
      if (salva.error) console.error('foto non salvata:', salva.error.message)
      console.log(`📷 ${nome}: ${letta.tipo || '?'} — targa "${letta.targa}" telaio "${letta.telaio}"${letta.nota ? ' — ' + letta.nota : ''}`)
      return json({ ok: true, ...letta, foto: salva.error ? '' : percorso })
    }

    // ── promemoria del giro piazzale + pulizia foto vecchie ─────────
    if (action === 'giro') {
      const { data: lista, error } = await supabase.rpc('_ing_giro_da_avvisare')
      if (error) return json({ ok: false, errore: error.message }, 500)
      const avvisati: string[] = []
      if ((lista || []).length) {
        const { data: k } = await supabase.from('push_config').select('public_key, private_key').eq('id', 1).maybeSingle()
        const giorno = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date())
        for (const p of (k ? lista : [])) {
          let n = 0
          for (const sub of (p.iscrizioni || [])) {
            const esito = await manda(sub, k, {
              title: 'Giro piazzale', body: 'Prima di chiudere: controlla che tutti i veicoli presenti siano in lista. Basta che lo faccia uno di voi.',
              url: PAGINA + '#giro', tag: 'giro-piazzale'
            })
            if (esito === 'ok') n++
            if (esito === 'scaduta') await supabase.from('push_iscrizioni').delete().eq('endpoint', sub.endpoint)
          }
          await supabase.from('push_inviati').upsert({ operatore: `giro:${p.operatore}`, giorno, dispositivi: n })
          avvisati.push(`${p.operatore} (${n})`)
        }
      }
      let tolte = 0
      const { data: vecchie } = await supabase.rpc('_ing_foto_vecchie')
      if ((vecchie || []).length) {
        const { error: e2 } = await supabase.storage.from('ingressi').remove(vecchie)
        if (!e2) { await supabase.rpc('_ing_foto_tolte', { p_foto: vecchie }); tolte = vecchie.length }
      }
      console.log(`🔔 giro piazzale: ${avvisati.length ? avvisati.join(', ') : 'nessuno da avvisare'} · foto tolte: ${tolte}`)
      return json({ ok: true, avvisati, foto_tolte: tolte })
    }

    return json({ ok: false, errore: 'Azione non riconosciuta' }, 400)
  } catch (e) {
    console.error('❌ Errore:', e)
    return json({ ok: false, errore: String(e) }, 500)
  }
})
