import { db, uid, nowISO } from '../../db/db.js'
import { importPlaces, saveList, saveCategory } from '../db/places-repo.js'

/**
 * Backup e compartilhamento de Lugares — porte de `utils/export.ts`.
 *
 * No app nativo tudo saía pelo `Share` do sistema (o JSON ia como TEXTO de uma
 * mensagem, o que quebrava em qualquer backup grande). Na web vira download de
 * arquivo, que é o que a operação sempre quis ser.
 *
 * As FOTOS não entram no backup em JSON de propósito: são megabytes de base64
 * que tornariam o arquivo inutilizável. Elas vivem no R2, que já é o backup
 * delas — e o JSON preserva a referência, então restaurar num navegador novo
 * traz as fotos de volta pelo servidor.
 */

export const SCHEMA_VERSION = 2

export async function buildExport() {
  const [places, visits, photos, lists, categories, achievements] = await Promise.all([
    db.places.toArray(), db.place_visits.toArray(), db.place_photos.toArray(),
    db.place_lists.toArray(), db.place_categories.toArray(), db.place_achievements.toArray()
  ])
  return {
    schemaVersion: SCHEMA_VERSION,
    app: 'lugares',
    exportedAt: nowISO(),
    places,
    visits,
    // `uploaded` é estado da máquina que exportou, não do dado. Levar junto faria
    // o navegador que importa achar que já mandou bytes que ele nunca teve.
    photos: photos.map(({ uploaded, ...rest }) => rest),
    lists,
    categories,
    achievements
  }
}

function download(filename, content, type) {
  const blob = new Blob([content], { type })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const stamp = () => new Date().toISOString().split('T')[0]

export async function exportJson() {
  const data = await buildExport()
  download(`lugares-backup-${stamp()}.json`, JSON.stringify(data, null, 2), 'application/json')
  return data.places.length
}

const csvEscape = (v) => {
  const s = String(v ?? '')
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export async function exportCsv() {
  const places = await db.places.toArray()
  const visits = await db.place_visits.toArray()
  const byPlace = new Map()
  for (const v of visits) byPlace.set(v.place_id, (byPlace.get(v.place_id) || 0) + 1)

  const header = ['Nome', 'Categoria', 'Endereço', 'Nota', 'Visitas', 'Tags', 'Status', 'Favorito', 'Fechou', 'Criado em']
  const rows = [header.join(',')]
  for (const p of places) {
    let tags = []
    try { tags = JSON.parse(p.tags || '[]') } catch {}
    rows.push([
      csvEscape(p.name), csvEscape(p.category), csvEscape(p.address),
      String(p.rating ?? 0), String(byPlace.get(p.id) || 0),
      csvEscape(tags.join('; ')), csvEscape(p.status),
      p.is_favorite ? 'Sim' : 'Não',
      p.is_permanently_closed ? 'Sim' : 'Não',
      csvEscape(String(p.created_at || '').split('T')[0])
    ].join(','))
  }
  download(`lugares-${stamp()}.csv`, rows.join('\n'), 'text/csv;charset=utf-8')
  return places.length
}

/**
 * Restaura de um backup JSON.
 *
 * `merge` (padrão) só traz o que ainda não existe — restaurar por engano não
 * pode apagar o que se cadastrou depois. `replace` limpa antes, e é escolha
 * explícita na tela.
 */
export async function importJson(text, mode = 'merge') {
  let parsed
  try { parsed = JSON.parse(text) } catch { throw new Error('JSON inválido') }
  if (!parsed || typeof parsed !== 'object') throw new Error('Estrutura inválida')

  const places = Array.isArray(parsed.places) ? parsed.places : []
  const visits = Array.isArray(parsed.visits) ? parsed.visits : []
  const lists = Array.isArray(parsed.lists) ? parsed.lists : []
  const categories = Array.isArray(parsed.categories) ? parsed.categories : []
  const photos = Array.isArray(parsed.photos) ? parsed.photos : []

  const existing = new Set((await db.places.toArray()).map((p) => p.id))
  const visitsBy = new Map()
  for (const v of visits) {
    if (!visitsBy.has(v.place_id)) visitsBy.set(v.place_id, [])
    visitsBy.get(v.place_id).push(v)
  }

  const entries = places
    .filter((p) => mode === 'replace' || !existing.has(p.id))
    .map((p) => ({ place: p, visits: visitsBy.get(p.id) || [] }))

  await importPlaces(entries)

  // Fotos entram como já enviadas: os bytes estão no R2 desde a exportação.
  for (const f of photos) {
    if (!entries.some((e) => e.place.id === f.place_id)) continue
    await db.place_photos.put({ ...f, uploaded: 1 })
  }
  for (const l of lists) await saveList({ ...l, place_ids: normalizeIds(l.place_ids) })
  for (const c of categories) await saveCategory(c)

  return { places: entries.length, lists: lists.length, categories: categories.length }
}

function normalizeIds(raw) {
  if (Array.isArray(raw)) return raw
  try {
    const arr = JSON.parse(raw || '[]')
    return Array.isArray(arr) ? arr : []
  } catch { return [] }
}

/** Texto de um lugar para compartilhar (Web Share no celular, cópia no desktop). */
export function placeShareText(place) {
  const lines = [`📍 ${place.name}`]
  if (place.address) lines.push(place.address)
  if (place.rating > 0) lines.push(`Nota: ${place.rating.toFixed(1)}/5`)
  if (place.notes) lines.push(`\n${place.notes}`)
  if (place.lat != null && place.lng != null) {
    lines.push(`\nhttps://www.google.com/maps/search/?api=1&query=${place.lat},${place.lng}`)
  }
  return lines.join('\n')
}

/**
 * Compartilha. Usa a Web Share API onde existe (celular) e cai para a área de
 * transferência no desktop, onde o menu nativo de compartilhamento não existe —
 * um botão que não faz nada seria pior que um botão que copia.
 */
export async function sharePlace(place) {
  const text = placeShareText(place)
  if (navigator.share) {
    try {
      await navigator.share({ title: place.name, text })
      return 'shared'
    } catch (e) {
      if (e?.name === 'AbortError') return 'cancelled'
    }
  }
  try {
    await navigator.clipboard.writeText(text)
    return 'copied'
  } catch {
    return 'failed'
  }
}
