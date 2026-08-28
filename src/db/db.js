import Dexie from 'dexie'

/**
 * IndexedDB local-first (Dexie). Espelha o schema canônico do D1 (ESPEC §3)
 * com as MESMAS chaves, para sincronização last-write-wins via `updated_at`.
 *
 * `outbox` é a fila de mutações feitas offline; são reenviadas ao Worker
 * quando há conexão (ESPEC §5, observação de sincronização).
 */
export const db = new Dexie('atlas-estudos')

db.version(1).stores({
  // chaves primárias + índices (espelham os índices recomendados do D1)
  courses: 'id, name, archived, created_at',
  goals: 'id, course_id, active, created_at',
  study_sessions: 'id, course_id, status, started_at, created_at',
  notes: 'id, course_id, updated_at, created_at',
  achievements: 'id, unlocked_at',
  // singletons (linha única): gamification(id=1) e settings por chave
  gamification: 'id',
  settings: 'key',
  // fila de sincronização
  outbox: '++seq, entity, op, ref_id, created_at'
})

// v2: imagens coladas no editor. LOCAL-ONLY (base64 nunca vai ao D1/outbox para não
// inflar a sincronização). O texto guarda só o placeholder `![alt]({{IMG_id}})`; aqui
// fica o base64 real, resolvido por id na hora de renderizar/exportar pro Notion.
db.version(2).stores({
  note_images: 'id, note_id, created_at'
})

// v3: tarefas com data-limite (provas/trabalhos/entregas) + Agenda. Espelha o D1 (tasks).
db.version(3).stores({
  tasks: 'id, course_id, due_date, status, updated_at, created_at'
})

// v4: revisão espaçada. `review_items` guarda questão objetiva E flashcard na MESMA
// tabela (o agendamento é o mesmo — ver lib/srs.js); `kind` separa os dois.
// `review_logs` é append-only: uma linha por resposta. É de propósito que não seja
// um contador agregado por dia — contador com last-write-wins entre dispositivos
// perde respostas; log append-only funde sem conflito.
db.version(4).stores({
  review_items: 'id, note_id, course_id, kind, due_date, state, updated_at, created_at',
  review_logs: 'id, item_id, note_id, day, rated_at'
})

export const uid = () =>
  (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now() + '-' + Math.random().toString(16).slice(2))

export const nowISO = () => new Date().toISOString()

/** Garante a linha única de gamificação (single-user, id=1). */
export async function ensureGamification() {
  const g = await db.gamification.get(1)
  if (!g) {
    const row = { id: 1, xp_total: 0, streak_count: 0, streak_last_day: null, updated_at: nowISO() }
    await db.gamification.put(row)
    return row
  }
  return g
}

/** Default de preferências não sensíveis (chaves de API NÃO ficam aqui — §2). */
export async function getSetting(key, fallback) {
  const row = await db.settings.get(key)
  return row ? row.value : fallback
}
export async function setSetting(key, value) {
  await db.settings.put({ key, value })
}
