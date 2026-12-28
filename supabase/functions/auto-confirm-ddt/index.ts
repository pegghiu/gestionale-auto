// ================================================================================
// auto-confirm-ddt — v8 (RIMOZIONE autocreazione schede da anagrafica)
// Supabase Edge Function — schedulata cron quotidiana
//
// CAMBIO COMPORTAMENTO v7 (mag 2026):
// - Le schede ora vengono create ESCLUSIVAMENTE dal form ORE COMMESSE
//   (via edge function process-ore-commesse, quando i dipendenti compilano).
// - Questa edge function NON crea più schede. Se un DDT non trova scheda
//   esistente, viene marcato "ambiguo" con motivo "no scheda — in attesa
//   del form" e resta in stato 'da_confermare'. Al prossimo cron run viene
//   ritentato: appena il form crea la scheda, il DDT si auto-conferma.
//
// COSA RESTA:
// 1. Match diretto su targa (rapportini.targa = targa_DDT, stato='bozza')
// 2. Match telaio elastico (suffisso 5/6/7 sul campo targa)
// 3. Match scheda già auto-creata in passato (note_interne ILIKE '%Telaio: VIN%')
//    → questo step serve solo per le schede CREATE PRIMA della v7. Per le nuove
//    questo match non trova nulla (le schede da form non hanno quel pattern).
// 4. ─── RIMOSSO ─── Fallback anagrafica Promek con autocreazione scheda.
//
// CHANGELOG:
// v2 (apr 2026): deduplica robusta su numero DDT canonico + corto.
// v3 (mag 2026): flag prezzo_da_confermare su prezzi sospetti.
// v4 (mag 2026): match telaio elastico (suffisso 5/6/7) su rapportini bozza.
// v5 (mag 2026): fallback anagrafica Promek con autocreazione scheda.
// v6 (mag 2026): match esplicito su note_interne per evitare ri-creazione.
// v7 (mag 2026): RIMOSSA autocreazione. Le schede nascono solo dal form.
// v8 (28 dic 2026): MAI su una scheda chiusa (con suffisso -CA, -CAF, -CP, -R, -F, ...): il DDT resta da_confermare.
// ================================================================================

import { createClient } from 'jsr:@supabase/supabase-js@2'

async function prossimoNumeroRapportino(supabase: any): Promise<string> {
  const anno = String(new Date().getFullYear()).slice(-2)
  const { data } = await supabase
    .from('rapportini_giornalieri')
    .select('numero')
    .like('numero', `${anno}/R/%`)
    .order('numero', { ascending: false })
    .limit(1)
  let next = 1
  if (data && data.length > 0) {
    const m = String(data[0].numero).match(/\/R\/(\d+)$/)
    if (m) next = parseInt(m[1]) + 1
  }
  return `${anno}/R/${String(next).padStart(4, '0')}`
}

function numeroCorto(numCanonico: string | null | undefined): string | null {
  if (!numCanonico) return null
  const m = String(numCanonico).match(/(\d+)\s*$/)
  if (!m) return null
  const senzaZeri = m[1].replace(/^0+/, '')
  return senzaZeri.length >= 4 ? senzaZeri : null
}

async function ddtGiaProcessato(
  supabase: any,
  schedaId: string,
  numCanonico: string
): Promise<{ duplicato: boolean; rapportinoEsistente?: string }> {
  if (!numCanonico || numCanonico.trim() === '') return { duplicato: false }

  const { data: rs } = await supabase
    .from('rapportini_giornalieri')
    .select('numero, note')
    .eq('scheda_id', schedaId)
    .not('note', 'is', null)
    .neq('note', '')

  if (!rs || rs.length === 0) return { duplicato: false }

  const corto = numeroCorto(numCanonico)
  const reCorto = corto
    ? new RegExp(`(?:BL[-/](?:VEN|CAR)[-/]|DDT[\\s/]+|[\\s/])0*${corto}(?!\\w)`, 'i')
    : null

  for (const r of rs) {
    const nota: string = String(r.note || '')
    if (numCanonico && nota.toUpperCase().includes(numCanonico.toUpperCase())) {
      return { duplicato: true, rapportinoEsistente: r.numero }
    }
    if (reCorto && reCorto.test(nota)) {
      return { duplicato: true, rapportinoEsistente: r.numero }
    }
  }
  return { duplicato: false }
}

/**
 * Cerca scheda bozza GIÀ auto-creata in passato per questo telaio (legacy v5/v6),
 * tramite il campo note_interne che contiene "Telaio: VIN".
 *
 * NOTA v7: da ora in poi nessuna nuova scheda auto-creata verrà generata. Questa
 * funzione serve solo a NON lasciare orfani i DDT relativi a schede già create
 * da cron precedenti. Le schede prodotte dal form ORE COMMESSE non corrispondono
 * mai a questo pattern (non scrivono "Telaio: VIN" in note_interne).
 */
async function cercaSchedaAutoCreata(
  supabase: any,
  telaio: string
): Promise<any | null> {
  if (!telaio || telaio.length < 11) return null
  const { data } = await supabase
    .from('rapportini')
    .select('id, numero, targa, modello')
    .eq('stato', 'bozza')
    .or('tipo.is.null,tipo.eq.') // v8: solo schede aperte
    .ilike('note_interne', `%Telaio: ${telaio}%`)
    .order('created_at', { ascending: true })
    .limit(1)
  return (data && data.length > 0) ? data[0] : null
}

Deno.serve(async (req) => {
  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  )

  try {
    const url = new URL(req.url)
    const giorni = parseInt(url.searchParams.get('giorni') || '30')
    const dryRun = url.searchParams.get('dry_run') === 'true'

    const oggi = new Date()
    oggi.setHours(0, 0, 0, 0)
    const da = new Date(oggi)
    da.setDate(da.getDate() - giorni)
    const a = new Date(oggi)
    a.setDate(a.getDate() + 1)

    console.log(`🔍 Cerco DDT da ${da.toISOString()} a ${a.toISOString()}`)

    const { data: ddts, error: errDdt } = await supabase
      .from('ddt_in_arrivo')
      .select('id, email_oggetto, email_data, ddt_estratto, targa_estratta, rapportino_id')
      .eq('stato', 'da_confermare')
      .gte('email_data', da.toISOString())
      .lt('email_data', a.toISOString())

    if (errDdt) {
      return Response.json({ ok: false, errore: errDdt.message }, { status: 500 })
    }

    console.log(`📦 ${ddts?.length || 0} DDT trovati in coda`)

    const sicuri: any[] = []
    const ambigui: any[] = []
    const giaProcessati: any[] = []
    const inAttesaForm: any[] = []   // v7: DDT senza scheda, in attesa che il form la crei
    const riusoSchedaAuto: any[] = [] // legacy: scheda auto-creata pre-v7 riutilizzata

    for (const d of ddts || []) {
      const targa = (d.targa_estratta || d.ddt_estratto?.targa || '').toUpperCase().trim()
      const telaio = String(d.ddt_estratto?.telaio || '').toUpperCase().replace(/[^A-Z0-9]/g, '')
      const tipoMov = d.ddt_estratto?.tipo_movimento || 'entrata'
      const righe = d.ddt_estratto?.righe || []
      const numCanonico = d.ddt_estratto?.numero || null
      const fornitore = d.ddt_estratto?.fornitore || ''
      const modelloDdt = d.ddt_estratto?.modello || ''

      const record = {
        ddt_id: d.id,
        oggetto: d.email_oggetto,
        targa,
        telaio,
        modello: modelloDdt,
        n_righe: righe.length,
        tipo_mov: tipoMov,
        num_canonico: numCanonico,
        fornitore
      }

      const targaStandardIT = /^[A-Z]{2}\d{3}[A-Z]{2}$/.test(targa)
      const telaioValido = telaio.length >= 11

      if (!targaStandardIT && !telaioValido) {
        ambigui.push({ ...record, motivo: 'né targa standard né telaio' })
        continue
      }
      if (tipoMov === 'reso') {
        ambigui.push({ ...record, motivo: 'reso (review manuale)' })
        continue
      }
      if (d.rapportino_id) {
        ambigui.push({ ...record, motivo: 'già processato (rapportino_id)' })
        continue
      }
      if (righe.length === 0) {
        ambigui.push({ ...record, motivo: 'nessuna riga' })
        continue
      }

      // ─── RICERCA SCHEDA BOZZA IN CASCATA ────────────────────────────
      // 1. Match diretto targa (rapportini.targa = targa)
      // 2. Match telaio elastico (suffisso 5/6/7 sul campo targa)
      // 3. Match telaio in note_interne (per schede legacy auto-create pre-v7)
      // 4. ─── RIMOSSO v7 ─── Fallback anagrafica → autocreazione scheda.
      //    Ora le schede possono essere create SOLO dal form ORE COMMESSE.
      //    Se nessuno dei match sopra colpisce, il DDT resta da_confermare
      //    e verrà ritentato al prossimo cron run (quando il form l'avrà creata).
      let sch: any[] = []
      let matchTipo = ''

      // 1. Targa esatta
      if (targaStandardIT) {
        const r = await supabase
          .from('rapportini')
          .select('id, numero, targa, modello')
          .eq('targa', targa)
          .eq('stato', 'bozza')
          .or('tipo.is.null,tipo.eq.') // v8: solo schede aperte
          .order('created_at', { ascending: true })
          .limit(1)
        sch = r.data || []
        if (sch.length > 0) matchTipo = 'targa'
      }

      // 2. Telaio elastico (suffisso 5/6/7 sul campo targa)
      if (sch.length === 0 && telaioValido) {
        const suff5 = telaio.slice(-5)
        const suff6 = telaio.slice(-6)
        const suff7 = telaio.slice(-7)

        const r = await supabase
          .from('rapportini')
          .select('id, numero, targa, modello')
          .eq('stato', 'bozza')
          .or('tipo.is.null,tipo.eq.') // v8: solo schede aperte
          .or(`targa.ilike.%${suff5},targa.ilike.%${suff6},targa.ilike.%${suff7}`)
          .order('created_at', { ascending: true })
        const tutti = r.data || []

        const uniche = Array.from(
          new Map(tutti.map((s: any) => [s.id, s])).values()
        )

        if (uniche.length === 1) {
          sch = uniche
          const t = String(uniche[0].targa || '').toUpperCase()
          if (t.endsWith(suff7))      matchTipo = 'telaio_7'
          else if (t.endsWith(suff6)) matchTipo = 'telaio_6'
          else                        matchTipo = 'telaio_5'
          console.log(`🔗 Match ${matchTipo}: DDT ${numCanonico} → scheda ${sch[0].numero} (targa: ${t})`)
        } else if (uniche.length > 1) {
          ambigui.push({
            ...record,
            motivo: `telaio ambiguo: ${uniche.length} schede bozza con suffisso 5-7`
          })
          continue
        }
      }

      // 3. Scheda CRON-AUTO già esistente pre-v7 (legacy)
      // Da v7 in poi nessuna nuova scheda auto-creata viene generata, ma quelle
      // generate prima della v7 esistono ancora e vanno usate per non lasciare
      // orfani i DDT che le riguardano.
      if (sch.length === 0 && telaioValido) {
        const schedaAuto = await cercaSchedaAutoCreata(supabase, telaio)
        if (schedaAuto) {
          sch = [schedaAuto]
          matchTipo = 'auto_creata_legacy'
          riusoSchedaAuto.push({ ...record, scheda: schedaAuto.numero })
          console.log(`♻️  Riuso scheda legacy auto-creata: DDT ${numCanonico} (telaio ${telaio}) → scheda ${schedaAuto.numero}`)
        }
      }

      // v8: doppia email di un DDT già caricato su una scheda chiusa della stessa targa → resta un duplicato
      if (targaStandardIT && numCanonico) {
        const { data: chiuse } = await supabase
          .from('rapportini')
          .select('id, numero, targa, modello')
          .eq('targa', targa)
          .eq('stato', 'bozza')
          .neq('tipo', '')
        for (const c of chiuse || []) {
          if ((await ddtGiaProcessato(supabase, c.id, numCanonico)).duplicato) { sch = [c]; matchTipo = 'targa'; break }
        }
      }

      // 4. ─── RIMOSSO v7 ─── Niente più autocreazione da anagrafica.
      // Il DDT resta in coda finché il form ORE COMMESSE non crea la scheda.
      if (sch.length === 0) {
        const motivo = telaioValido
          ? `no scheda — in attesa form (targa "${targa}", telaio …${telaio.slice(-7)})`
          : 'no scheda — in attesa form'
        inAttesaForm.push({ ...record, motivo })
        ambigui.push({ ...record, motivo })
        continue
      }

      // ── DEDUPLICA: questo DDT è già stato processato per questa scheda? ──
      if (numCanonico) {
        const dup = await ddtGiaProcessato(supabase, sch[0].id, numCanonico)
        if (dup.duplicato) {
          giaProcessati.push({
            ...record,
            scheda: sch[0].numero,
            scheda_id: sch[0].id,
            motivo: `duplicato di ${dup.rapportinoEsistente}`
          })
          if (!dryRun) {
            const { error: errUp } = await supabase
              .from('ddt_in_arrivo')
              .update({
                stato:         'confermato',
                confermato_at: new Date().toISOString(),
                confermato_da: 'auto-cron-dedup',
                rapportino_id: sch[0].id // FK ddt_rapportino_fk → rapportini.id
              })
              .eq('id', d.id)
            if (errUp) console.error('❌ Errore update DDT (dedup):', errUp.message)
          }
          continue
        }
      }

      sicuri.push({ ...record, scheda: sch[0].numero, scheda_id: sch[0].id, righe, match_tipo: matchTipo })
    }

    console.log(`✅ ${sicuri.length} sicuri | ⚠️ ${ambigui.length} ambigui (di cui ${inAttesaForm.length} in attesa form) | 🔁 ${giaProcessati.length} già | ♻️ ${riusoSchedaAuto.length} riuso legacy`)

    if (dryRun) {
      return Response.json({
        ok: true,
        dry_run: true,
        sicuri:         sicuri.map(s => ({ ddt: s.oggetto, num: s.num_canonico, targa: s.targa, telaio: s.telaio || null, scheda: s.scheda, match: s.match_tipo, n_righe: s.n_righe })),
        ambigui:        ambigui.map(a => ({ ddt: a.oggetto, num: a.num_canonico, targa: a.targa, telaio: a.telaio || null, motivo: a.motivo })),
        gia_processati: giaProcessati.map(g => ({ ddt: g.oggetto, num: g.num_canonico, scheda: g.scheda, motivo: g.motivo })),
        in_attesa_form: inAttesaForm.map(x => ({ ddt: x.oggetto, num: x.num_canonico, targa: x.targa, telaio: x.telaio || null })),
        riuso_scheda_auto: riusoSchedaAuto.map(r => ({ ddt: r.oggetto, num: r.num_canonico, scheda: r.scheda }))
      })
    }

    const processati: any[] = []
    const errori: any[] = []

    for (const s of sicuri) {
      try {
        const elementi: any[] = []
        for (const r of s.righe) {
          const codice = (r.codice || '').trim()
          let prezzo = 0
          let fonte_prezzo = 'nessuna'

          if (codice) {
            const { data: art } = await supabase
              .from('articoli')
              .select('prezzo_vendita')
              .or(`codice.eq.${codice},codice_fornitore.eq.${codice}`)
              .limit(1)
            if (art?.[0]?.prezzo_vendita > 0) {
              prezzo = art[0].prezzo_vendita
              fonte_prezzo = 'articoli'
            }
          }
          if (prezzo <= 0 && r.prezzo_listino > 0) {
            prezzo = r.prezzo_listino
            fonte_prezzo = 'listino'
          }
          if (prezzo <= 0 && r.prezzo_netto > 0) {
            prezzo = r.prezzo_netto
            fonte_prezzo = 'netto'
          }

          const sospetto = (
            fonte_prezzo === 'netto' ||
            fonte_prezzo === 'nessuna' ||
            prezzo <= 0 ||
            (fonte_prezzo === 'listino'
              && (r.prezzo_netto || 0) > 0
              && Math.abs((r.prezzo_listino || 0) - (r.prezzo_netto || 0)) < 0.01)
          )

          const elemento: any = {
            codice,
            descrizione: r.descrizione,
            qty: r.qty || 1,
            prezzo,
            iva_pct: 22,
            tipo: 'ricambio'
          }
          if (sospetto) {
            elemento.prezzo_da_confermare = true
            elemento._fonte_prezzo = fonte_prezzo
          }
          elementi.push(elemento)
        }

        const totRic = elementi.reduce((sum, e) => sum + e.prezzo * e.qty, 0)
        const nSospetti = elementi.filter(e => e.prezzo_da_confermare).length

        const numeroRap = await prossimoNumeroRapportino(supabase)

        const notaNorm = `Ricambi DDT ${s.num_canonico || '?'}`
          + (s.fornitore ? ` — ${s.fornitore}` : '')
          + (s.oggetto ? ` | ${s.oggetto}` : '')

        const { data: rapIns, error: errR } = await supabase
          .from('rapportini_giornalieri')
          .insert({
            scheda_id:   s.scheda_id,
            numero:      numeroRap,
            data:        new Date().toISOString().slice(0, 10),
            tecnico:     '',
            note:        notaNorm,
            ore:         [],
            elementi,
            h_totali:    0,
            tot_ore:     0,
            tot_ricambi: totRic,
            totale:      totRic
          })
          .select()
          .single()

        if (errR) {
          console.error(`❌ Errore insert rapportino DDT ${s.num_canonico}:`, errR.message)
          errori.push({ ddt: s.oggetto, errore: errR.message })
          continue
        }

        // CRITICO: aggiornamento DDT a confermato.
        // Se questo step fallisce, al prossimo cron il DDT verrà riprocessato.
        const { error: errUpd } = await supabase
          .from('ddt_in_arrivo')
          .update({
            stato:         'confermato',
            confermato_at: new Date().toISOString(),
            confermato_da: 'auto-cron',
            rapportino_id: s.scheda_id // FK ddt_rapportino_fk → rapportini.id
          })
          .eq('id', s.ddt_id)
        if (errUpd) {
          console.error(`❌ ERRORE UPDATE DDT ${s.num_canonico}:`, errUpd.message)
          errori.push({ ddt: s.oggetto, errore: `update DDT fallito: ${errUpd.message}` })
        }

        const { data: raps } = await supabase
          .from('rapportini_giornalieri')
          .select('numero, data, tecnico, note, ore, elementi, totale, created_at')
          .eq('scheda_id', s.scheda_id)
          .order('created_at')

        const imp = Math.round((raps || []).reduce((sum, r) => sum + (r.totale || 0), 0) * 100) / 100
        const iva = Math.round(imp * 22) / 100
        const tot = Math.round((imp + iva) * 100) / 100

        const rapJson = (raps || []).map(r => ({
          _id:     Date.parse(r.created_at),
          numero:  r.numero,
          data:    r.data,
          tecnico: r.tecnico || '',
          note:    r.note || '',
          ore:     r.ore || [],
          elementi: r.elementi || []
        }))

        await supabase
          .from('rapportini')
          .update({
            rapportini_giornalieri: rapJson,
            imponibile: imp,
            iva,
            totale: tot
          })
          .eq('id', s.scheda_id)

        processati.push({
          ddt:      s.oggetto,
          num:      s.num_canonico,
          targa:    s.targa,
          scheda:   s.scheda,
          rap:      numeroRap,
          totale:   totRic.toFixed(2),
          sospetti: nSospetti,
          match:    s.match_tipo
        })
      } catch (e) {
        console.error(`❌ Eccezione DDT ${s.num_canonico}:`, e)
        errori.push({ ddt: s.oggetto, errore: String(e) })
      }
    }

    console.log(`✓ Processati: ${processati.length} | Errori: ${errori.length} | Già: ${giaProcessati.length} | Ambigui: ${ambigui.length} | In attesa form: ${inAttesaForm.length} | Riuso legacy: ${riusoSchedaAuto.length}`)
    const totSospetti = processati.reduce((n, p) => n + (p.sospetti || 0), 0)
    if (totSospetti > 0) {
      console.log(`⚠️ ${totSospetti} elementi marcati prezzo_da_confermare`)
    }

    return Response.json({
      ok: true,
      timestamp: new Date().toISOString(),
      range_giorni: giorni,
      processati: processati.length,
      gia_processati: giaProcessati.length,
      ambigui: ambigui.length,
      in_attesa_form: inAttesaForm.length,
      errori: errori.length,
      autopromossi: 0,                        // v7: rimosso, sempre 0 per retro-compatibilità
      riuso_scheda_auto: riusoSchedaAuto.length,
      sospetti_marcati: totSospetti,
      dettaglio: {
        processati,
        gia_processati: giaProcessati,
        in_attesa_form: inAttesaForm,
        autopromossi: [],                     // v7: rimosso, sempre [] per retro-compatibilità
        riuso_scheda_auto: riusoSchedaAuto,
        errori,
        ambigui
      }
    })

  } catch (e) {
    console.error('❌ Errore generale:', e)
    return Response.json({ ok: false, errore: String(e) }, { status: 500 })
  }
})