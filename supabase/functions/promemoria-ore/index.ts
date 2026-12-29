// ========================================================================
// promemoria-ore — v4
// Supabase Edge Function: notifiche sul telefono ("web push") ai ragazzi dell'officina
// per ricordare di segnare le ore prima di andare a casa (maschera interventi.html).
//
// Chi la chiama:
//   • pg_cron ogni 15 minuti nel tardo pomeriggio (lun-ven) → body {} :
//       avvisa chi ha l'ora del promemoria (operatori.promemoria_ora: 17:45, Davide 18:15)
//       scattata da meno di 30 minuti, una sola volta al giorno, e solo se oggi ha segnato meno di 8 ore.
//       La scelta è fatta in SQL da _push_da_avvisare().
//       Il sabato alle 7:00 manda a ciascuno il riepilogo personale della settimana (_push_settimanale()).
//   • la pagina interventi.html → body { action:'prova', token } : notifica di prova ai telefoni dell'operatore.
//   • body { action:'avvia' } : crea le chiavi del servizio se mancano (da fare una volta).
//
// Le chiavi VAPID vengono generate qui al primo avvio e salvate in push_config
// (tabella leggibile solo dal ruolo di servizio). La parte pubblica arriva alla pagina tramite int_dati.
// ========================================================================
import { createClient } from 'jsr:@supabase/supabase-js@2'
import webpush from 'npm:web-push@3.6.7'

const CONTATTO = 'mailto:officina.paghera@gmail.com'
const PAGINA = 'https://pegghiu.github.io/gestionale-auto/interventi.html'
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
}
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })
const fmtH = (n: number) => String(Math.round((n || 0) * 100) / 100).replace('.', ',')

async function chiavi(supabase: any): Promise<{ public_key: string; private_key: string }> {
  const { data } = await supabase.from('push_config').select('public_key, private_key').eq('id', 1).maybeSingle()
  if (data) return data
  const k = webpush.generateVAPIDKeys()
  await supabase.from('push_config').insert({ id: 1, public_key: k.publicKey, private_key: k.privateKey })
  // se due chiamate partono insieme vince la prima: rileggo quella salvata
  const { data: salvata } = await supabase.from('push_config').select('public_key, private_key').eq('id', 1).single()
  return salvata
}

// Manda una notifica a un telefono. Ritorna 'ok', 'scaduta' (iscrizione da cancellare) o 'errore NNN'.
async function manda(sub: any, k: { public_key: string; private_key: string }, messaggio: Record<string, unknown>): Promise<string> {
  try {
    const d = webpush.generateRequestDetails(sub, JSON.stringify(messaggio), {
      TTL: 3 * 3600, urgency: 'high',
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

async function mandaATutti(supabase: any, iscrizioni: any[], k: any, messaggio: Record<string, unknown>): Promise<number> {
  let arrivate = 0
  for (const sub of (iscrizioni || [])) {
    const esito = await manda(sub, k, messaggio)
    if (esito === 'ok') arrivate++
    if (esito === 'scaduta') await supabase.from('push_iscrizioni').delete().eq('endpoint', sub.endpoint)
    else await supabase.from('push_iscrizioni').update({ ultimo_esito: `${new Date().toISOString()} ${esito}` }).eq('endpoint', sub.endpoint)
  }
  return arrivate
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ ok: false, errore: 'Metodo non ammesso' }, 405)
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  try {
    const body = await req.json().catch(() => ({}))
    const action = String(body.action || 'promemoria').toLowerCase()
    const k = await chiavi(supabase)
    if (action === 'avvia') return json({ ok: true, versione: 'v4' })

    // ── notifica di prova chiesta dalla pagina ──────────────────────
    if (action === 'prova') {
      const { data, error } = await supabase.rpc('_push_di_token', { p_token: body.token })
      if (error) return json({ ok: false, errore: 'Sessione non valida' }, 401)
      const n = await mandaATutti(supabase, data.iscrizioni, k, {
        title: 'Paghera Auto', body: `Prova riuscita, ${data.operatore}. Il promemoria arriverà alle ${data.ora}.`, url: PAGINA, tag: 'prova'
      })
      return json({ ok: n > 0, dispositivi: n, errore: n > 0 ? undefined : 'Nessun telefono ha ricevuto la notifica' })
    }

    // ── promemoria di fine giornata ─────────────────────────────────
    const { data: lista, error } = await supabase.rpc('_push_da_avvisare')
    if (error) return json({ ok: false, errore: error.message }, 500)
    const giorno = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date())   // AAAA-MM-GG
    const avvisati: string[] = []
    for (const p of (lista || [])) {
      const ore = parseFloat(p.ore) || 0
      const n = await mandaATutti(supabase, p.iscrizioni, k, {
        title: 'Segna le ore di oggi',
        // v4 (29/12/2026): suggerisce le targhe dei veicoli in officina con la scheda aperta
        body: (ore > 0 ? `Oggi hai segnato ${fmtH(ore)} h. ` : 'Oggi non hai ancora segnato ore. ') +
          (p.targhe?.length ? `In officina: ${p.targhe.join(', ')}.` : 'Completale prima di andare a casa: lavori, ferie, varie.'),
        url: PAGINA, tag: 'promemoria-ore'
      })
      await supabase.from('push_inviati').upsert({ operatore: p.operatore, giorno, dispositivi: n })
      avvisati.push(`${p.operatore} (${n})`)
    }
    // ── riepilogo personale della settimana (sabato alle 7:00) ──────
    const { data: sett } = await supabase.rpc('_push_settimanale')
    const riepiloghi: string[] = []
    for (const p of (sett || [])) {
      const r = p.riepilogo || {}
      const v = parseFloat(r.veicoli) || 0, va = parseFloat(r.varie) || 0, fe = parseFloat(r.ferie) || 0
      const inPiu = (r.differenze || []).reduce((a: number, d: any) => a + (parseFloat(d.quota) || 0), 0)
      const manc = parseFloat(r.mancanti) || 0   // ore attese (lun-ven, tolti festivi e ferie) non ancora segnate
      const parti = [`${fmtH(v)} h sui veicoli`]
      if (va > 0) parti.push(`${fmtH(va)} h varie`)
      if (fe > 0) parti.push(`${fmtH(fe)} h ferie o permessi`)
      const n = await mandaATutti(supabase, p.iscrizioni, k, {
        title: 'La tua settimana',
        body: `${parti.join(', ')}: totale ${fmtH(v + va + fe)} h.` + (manc > 0 ? ` Mancano all'appello ${fmtH(manc)} h.` : '') + (inPiu > 0 ? ` ${fmtH(inPiu)} h in più rispetto al fatturato, da vedere insieme.` : '') + ' Tocca per il dettaglio.',
        url: PAGINA + '#settimana', tag: 'riepilogo-settimana'
      })
      await supabase.from('push_inviati').upsert({ operatore: `settimana:${p.operatore}`, giorno, dispositivi: n })
      riepiloghi.push(`${p.operatore} (${n})`)
    }
    console.log(`🔔 promemoria: ${avvisati.length ? avvisati.join(', ') : 'nessuno'} · riepiloghi settimanali: ${riepiloghi.length ? riepiloghi.join(', ') : 'nessuno'}`)
    return json({ ok: true, avvisati, riepiloghi })
  } catch (e) {
    console.error('❌ Errore:', e)
    return json({ ok: false, errore: String(e) }, 500)
  }
})
