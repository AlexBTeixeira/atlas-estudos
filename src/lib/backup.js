import { db } from '../db/db.js'
import { enqueue, flushOutbox } from '../api/client.js'
import { recomputeGamification } from './gamification.js'

/**
 * Backup local-first: exporta/importa todo o conteúdo do Dexie num JSON.
 * Reforça a posse dos dados (o app é single-user, sem login obrigatório).
 * A fila `outbox` NÃO é exportada; na importação re-enfileiramos para sincronizar.
 */
const TABLES = ['courses', 'goals', 'study_sessions', 'notes', 'achievements', 'gamification', 'settings']

export async function exportBackup() {
  const rows = await Promise.all(TABLES.map((t) => db[t].toArray()))
  const data = Object.fromEntries(TABLES.map((t, i) => [t, rows[i]]))
  const payload = { app: 'atlas-estudos', version: 1, exported_at: new Date().toISOString(), data }

  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `atlas-backup-${new Date().toISOString().slice(0, 10)}.json`
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

export async function importBackup(file) {
  const parsed = JSON.parse(await file.text())
  const d = parsed?.data
  if (!d || typeof d !== 'object' || parsed.app !== 'atlas-estudos') {
    throw new Error('arquivo de backup inválido')
  }

  let count = 0
  await db.transaction('rw', db.courses, db.goals, db.study_sessions, db.notes, db.achievements, db.gamification, db.settings, async () => {
    for (const c of d.courses || []) { await db.courses.put(c); count++ }
    for (const g of d.goals || []) { await db.goals.put(g); count++ }
    for (const s of d.study_sessions || []) { await db.study_sessions.put(s); count++ }
    for (const n of d.notes || []) { await db.notes.put(n); count++ }
    for (const a of d.achievements || []) { await db.achievements.put(a); count++ }
    for (const s of d.settings || []) { await db.settings.put(s); count++ }
    if (Array.isArray(d.gamification) && d.gamification[0]) await db.gamification.put({ ...d.gamification[0], id: 1 })
  })

  // Re-enfileira as entidades sincronizáveis para subir ao Worker (last-write-wins).
  for (const c of d.courses || []) await enqueue('course', 'upsert', c, c.id)
  for (const g of d.goals || []) await enqueue('goal', 'upsert', g, g.id)
  for (const n of d.notes || []) await enqueue('note', 'upsert', n, n.id)
  for (const s of d.study_sessions || []) await enqueue('session', 'upsert', s, s.id)

  await recomputeGamification()
  flushOutbox()
  return count
}
