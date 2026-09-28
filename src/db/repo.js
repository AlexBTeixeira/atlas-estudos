import { db, uid, nowISO } from './db.js'
import { api, enqueue, flushOutbox, outboxSnapshot } from '../api/client.js'
import { recomputeGamification } from '../lib/gamification.js'
import { placeholderIds } from '../lib/images.js'
import { pullReview, deleteReviewItemsOfNote } from './review-repo.js'
import { pullDisciplines } from './discipline-repo.js'

/**
 * Repositório local-first: toda escrita grava no IndexedDB (instantâneo, offline)
 * e enfileira para o Worker (sync em background). A UI nunca bloqueia esperando rede.
 */

/**
 * Pull (descida): traz do Worker o que outros dispositivos gravaram e funde no
 * IndexedDB. É o que faltava para a persistência multi-dispositivo — antes o sync
 * só subia (push). Estratégia: primeiro empurra pendências locais (outbox), depois
 * baixa e funde com last-write-wins. Por fim, reconcilia a gamificação derivada.
 */
let pulling = false
export async function pullFromServer() {
  if (pulling) return { skipped: true }
  if (!navigator.onLine) return { offline: true }
  pulling = true
  try {
    // sobe pendências antes de baixar (evita sobrescrever local não-sincronizado)
    const push = await flushOutbox()
    let courses, goals, notes, sessions, tasks
    try {
      ;[courses, goals, notes, sessions, tasks] = await Promise.all([
        api.getCourses(), api.getGoals(), api.getNotes(), api.getSessions(), api.getTasks()
      ])
    } catch (e) {
      return { ...push, pullFailed: true, error: e?.detail || e?.message || '' } // servidor indisponível: segue 100% local
    }

    await db.transaction('rw', db.courses, db.goals, db.notes, db.study_sessions, db.tasks, async () => {
      for (const c of courses || []) {
        const local = await db.courses.get(c.id)
        // last-write-wins por updated_at; preserva edição local ainda não sincronizada.
        if (!local || (local.updated_at || '') <= (c.updated_at || '')) await db.courses.put(c)
      }
      for (const g of goals || []) await db.goals.put(g)

      for (const n of notes || []) {
        const local = await db.notes.get(n.id)
        // last-write-wins por updated_at; mantém nota local mais recente (ainda no outbox).
        if (!local || (local.updated_at || '') <= (n.updated_at || '')) await db.notes.put(n)
      }

      for (const s of sessions || []) {
        const local = await db.study_sessions.get(s.id)
        // não derruba uma sessão ATIVA local (cronômetro em andamento) com a versão do servidor.
        if (local && (local.status === 'running' || local.status === 'paused')) continue
        await db.study_sessions.put({ ...s, last_resumed_at: local?.last_resumed_at ?? null })
      }

      for (const t of tasks || []) {
        const local = await db.tasks.get(t.id)
        // last-write-wins por updated_at; preserva tarefa local mais recente (ainda no outbox).
        if (!local || (local.updated_at || '') <= (t.updated_at || '')) await db.tasks.put(t)
      }
    })

    // Revisão desce depois das notas: os itens referenciam `note_id` no D1
    // (FK com ON DELETE CASCADE) e a ordem evita item órfão no Dexie.
    await pullReview()
    // Disciplinas por último e tolerante a falha: num D1 sem a migração 0006 o
    // bundle devolve 422, e isso não pode derrubar a descida do resto.
    await pullDisciplines()

    await recomputeGamification()
    return {
      ...push,
      pulled: {
        courses: courses?.length || 0, goals: goals?.length || 0, notes: notes?.length || 0,
        sessions: sessions?.length || 0, tasks: tasks?.length || 0
      }
    }
  } finally {
    pulling = false
  }
}

/**
 * Sincronização SOB DEMANDA (duplo clique no logo, botão de Configurações):
 * sobe a fila, baixa o que mudou e devolve o que aconteceu de verdade —
 * inclusive quantas pendências continuam travadas depois de tentar.
 */
export async function syncNow() {
  const before = await db.outbox.count()
  const r = (await pullFromServer()) || {}
  const pending = await db.outbox.count()
  const stuck = (await outboxSnapshot(200)).filter((i) => i.blocked)
  return { ...r, before, pending, stuck: stuck.length, firstError: stuck[0]?.error || null }
}

/**
 * Registros locais que apontam para um pai que NÃO existe localmente. É a causa
 * clássica de pendência eterna: o D1 tem FK, então uma nota cujo curso sumiu, ou
 * um item de revisão cuja nota foi apagada, é recusado para sempre — e nenhum
 * "reenviar" resolve, porque o pai não existe em lugar nenhum para ser enviado
 * antes. Só DIAGNOSTICA (não altera nem apaga nada).
 */
export async function findOrphans() {
  const [courses, notes, sessions, goals, tasks, items] = await Promise.all([
    db.courses.toArray(), db.notes.toArray(), db.study_sessions.toArray(),
    db.goals.toArray(), db.tasks.toArray(), db.review_items.toArray()
  ])
  const courseIds = new Set(courses.map((c) => c.id))
  const noteIds = new Set(notes.map((n) => n.id))
  const out = []
  const semCurso = (r) => r.course_id && !courseIds.has(r.course_id)
  for (const n of notes) if (semCurso(n)) out.push({ kind: 'Nota', id: n.id, title: n.title, missing: 'curso' })
  for (const s of sessions) if (semCurso(s)) out.push({ kind: 'Sessão', id: s.id, title: s.started_at, missing: 'curso' })
  for (const g of goals) if (semCurso(g)) out.push({ kind: 'Meta', id: g.id, title: g.kind, missing: 'curso' })
  for (const t of tasks) if (semCurso(t)) out.push({ kind: 'Tarefa', id: t.id, title: t.title, missing: 'curso' })
  for (const i of items) {
    if (i.note_id && !noteIds.has(i.note_id)) out.push({ kind: 'Revisão', id: i.id, title: i.front, missing: 'nota' })
  }
  return out
}

/**
 * Reenvia TODOS os dados locais ao servidor, na ordem de dependência
 * (cursos → metas/notas → sessões). O outbox só guarda PENDÊNCIAS, então itens já
 * sincronizados não voltam sozinhos — use isto quando o D1 remoto foi resetado ou
 * divergiu (ex.: notas falhando com FOREIGN KEY porque o curso não está mais no remoto).
 * A ordem importa: notas/sessões referenciam o curso por FK, então cursos vão primeiro.
 * Devolve a contagem reenviada.
 */
export async function pushAllToServer() {
  const [courses, goals, notes, sessions, tasks, reviewItems, reviewLogs, disciplines] = await Promise.all([
    db.courses.toArray(), db.goals.toArray(), db.notes.toArray(), db.study_sessions.toArray(), db.tasks.toArray(),
    db.review_items.toArray(), db.review_logs.toArray(), db.disciplines.toArray()
  ])
  for (const c of courses) await enqueue('course', 'upsert', c, c.id)
  for (const g of goals) await enqueue('goal', 'upsert', g, g.id)
  // Disciplinas dependem do curso (FK) e antecedem notas/tarefas que apontam para elas.
  for (const d of disciplines) await enqueue('discipline', 'upsert', d, d.id)
  for (const n of notes) await enqueue('note', 'upsert', n, n.id)
  for (const s of sessions) await enqueue('session', 'upsert', s, s.id)
  for (const t of tasks) await enqueue('task', 'upsert', t, t.id)
  // Revisão sobe em lotes de 50 (uma requisição por lote em vez de uma por item).
  for (let i = 0; i < reviewItems.length; i += 50) {
    const chunk = reviewItems.slice(i, i + 50)
    await enqueue('review_item', 'bulk', { items: chunk }, chunk[0].id)
  }
  for (let i = 0; i < reviewLogs.length; i += 100) {
    const chunk = reviewLogs.slice(i, i + 100)
    await enqueue('review_log', 'insert', { logs: chunk }, chunk[0].id)
  }
  // 1º flush põe os cursos no remoto; 2º drena notas/sessões/tarefas que estavam presas atrás deles.
  await flushOutbox()
  const r = await flushOutbox()
  return {
    courses: courses.length, goals: goals.length, notes: notes.length,
    sessions: sessions.length, tasks: tasks.length, reviewItems: reviewItems.length,
    // O que de fato subiu, e o que o servidor recusou: dizer "reenviado: 120 notas"
    // quando 6 registros voltaram com erro é o que fazia o número pendente não sair do lugar.
    sent: r.sent || 0, stuck: r.stuck || 0, pending: r.pending ?? 0, offline: !!r.offline
  }
}

// ---------------- Cursos ----------------
export async function createCourse({
  name, shape = 'dot', notion_parent_id = null,
  institution = null, url = null, kind = null, instructor = null,
  workload_hours = null, start_date = null, end_date = null, status = 'ativo'
}) {
  const row = {
    id: uid(), name: name.trim(), shape, notion_parent_id,
    institution: institution || null, url: url || null, kind: kind || null,
    instructor: instructor || null,
    workload_hours: workload_hours != null && workload_hours !== '' ? Number(workload_hours) : null,
    start_date: start_date || null, end_date: end_date || null,
    status: status || 'ativo',
    created_at: nowISO(), updated_at: nowISO(), archived: 0
  }
  await db.courses.put(row)
  await enqueue('course', 'upsert', row, row.id)
  flushOutbox()
  return row
}
export async function updateCourse(id, patch) {
  const cur = await db.courses.get(id)
  if (!cur) return
  const row = { ...cur, ...patch, updated_at: nowISO() }
  await db.courses.put(row)
  await enqueue('course', 'upsert', row, id)
  flushOutbox()
  return row
}
export async function archiveCourse(id) {
  return updateCourse(id, { archived: 1 })
}

// ---------------- Metas ----------------
export async function createGoal({ course_id, kind, target }) {
  const row = { id: uid(), course_id, kind, target: Number(target), active: 1, created_at: nowISO() }
  await db.goals.put(row)
  await enqueue('goal', 'upsert', row, row.id)
  flushOutbox()
  return row
}
export async function updateGoal(id, patch) {
  const cur = await db.goals.get(id)
  if (!cur) return
  const row = { ...cur, ...patch }
  await db.goals.put(row)
  await enqueue('goal', 'upsert', row, id)
  flushOutbox()
  return row
}
export async function deleteGoal(id) {
  await db.goals.delete(id)
  await enqueue('goal', 'upsert', { id, _deleted: true }, id)
  flushOutbox()
}

// ---------------- Notas ----------------
export async function saveNote(partial) {
  const id = partial.id || uid()
  const cur = partial.id ? await db.notes.get(partial.id) : null
  const row = {
    id,
    course_id: partial.course_id ?? cur?.course_id ?? null,
    // `undefined` preserva; `null` explícito solta a nota da disciplina.
    discipline_id: partial.discipline_id !== undefined ? partial.discipline_id : (cur?.discipline_id ?? null),
    title: (partial.title ?? cur?.title ?? 'Sem título') || 'Sem título',
    original_text: partial.original_text ?? cur?.original_text ?? '',
    enriched_text: partial.enriched_text ?? cur?.enriched_text ?? null,
    tags: partial.tags ?? cur?.tags ?? '[]',
    notion_page_id: partial.notion_page_id ?? cur?.notion_page_id ?? null,
    notion_url: partial.notion_url ?? cur?.notion_url ?? null,
    created_at: cur?.created_at ?? nowISO(),
    updated_at: nowISO()
  }
  await db.notes.put(row)
  await enqueue('note', 'upsert', row, id)
  flushOutbox()
  return row
}
/** Lê o campo `tags` (JSON string) de uma nota de forma tolerante. */
function readTags(raw) {
  try { const a = JSON.parse(raw || '[]'); return Array.isArray(a) ? a.filter(Boolean) : [] } catch { return [] }
}

/** Notas SEM tags — as candidatas ao backfill (nota vazia não conta). */
export async function notesMissingTags() {
  const all = await db.notes.toArray()
  return all.filter((n) => readTags(n.tags).length === 0 && (n.original_text || n.enriched_text || '').trim().length > 40)
}

/**
 * Backfill de tags para notas antigas (as que existem desde antes da curadoria por IA).
 *
 * Só ESCREVE o campo `tags` — nunca toca no texto, no título, no vínculo de curso
 * nem apaga nada; e passa por `saveNote`, então cada nota vai para o outbox e sobe
 * ao D1 pelo mesmo caminho last-write-wins de sempre. Sequencial e com pausa de
 * ~3,4s entre as chamadas: o proxy aceita `AI_RATE_LIMIT` (default 20) por minuto
 * por IP, então esse ritmo (~17/min) fica abaixo do teto e o backfill não morre em 429.
 *
 * `onProgress({ done, total, title })` alimenta a barra em Configurações.
 * Devolve `{ total, tagged, skipped, failed, stopped }`.
 */
export async function backfillNoteTags({ onProgress, delayMs = 3400, shouldStop } = {}) {
  const pending = await notesMissingTags()
  const total = pending.length
  let tagged = 0, skipped = 0, failed = 0, stopped = false

  for (let i = 0; i < pending.length; i++) {
    if (shouldStop?.()) { stopped = true; break }
    const n = pending[i]
    onProgress?.({ done: i, total, title: n.title })
    try {
      // O texto enriquecido descreve melhor o conteúdo; cai no original quando não há.
      const source = (n.enriched_text || n.original_text || '').slice(0, 6000)
      const { tags } = await api.tags(source)
      if (tags?.length) {
        await saveNote({ id: n.id, tags: JSON.stringify(tags) })
        tagged++
      } else skipped++
    } catch (e) {
      failed++
      // 429 = rate limit: parar é melhor que martelar o Worker e falhar o resto.
      if (String(e?.message || '').startsWith('429')) { stopped = true; break }
    }
    if (i < pending.length - 1) await new Promise((r) => setTimeout(r, delayMs))
  }

  onProgress?.({ done: tagged + skipped + failed, total, title: null })
  return { total, tagged, skipped, failed, stopped }
}

export async function deleteNote(id) {
  // Limpa as imagens coladas locais (placeholders no texto + vínculo por note_id).
  const cur = await db.notes.get(id)
  const ids = new Set([...placeholderIds(cur?.original_text), ...placeholderIds(cur?.enriched_text)])
  if (ids.size) await db.note_images.bulkDelete([...ids]).catch(() => {})
  await db.note_images.where('note_id').equals(id).delete().catch(() => {})
  // Questões/flashcards nascem da nota: sem a nota eles não têm origem nem sentido.
  await deleteReviewItemsOfNote(id)
  await db.notes.delete(id)
  await enqueue('note', 'upsert', { id, _deleted: true }, id)
  flushOutbox()
}

// ---------------- Tarefas (datas-limite / Agenda) ----------------
export async function createTask({
  title, course_id = null, discipline_id = null, kind = null, due_date = null, priority = 'media', notes = null
}) {
  const row = {
    id: uid(),
    title: (title || '').trim() || 'Sem título',
    course_id: course_id || null,
    discipline_id: discipline_id || null,
    kind: kind || null,
    due_date: due_date || null,
    priority: priority || 'media',
    notes: notes || null,
    status: 'pending', completed_at: null,
    created_at: nowISO(), updated_at: nowISO()
  }
  await db.tasks.put(row)
  await enqueue('task', 'upsert', row, row.id)
  flushOutbox()
  return row
}

export async function updateTask(id, patch) {
  const cur = await db.tasks.get(id)
  if (!cur) return
  const row = { ...cur, ...patch, updated_at: nowISO() }
  await db.tasks.put(row)
  await enqueue('task', 'upsert', row, id)
  flushOutbox()
  return row
}

/** Alterna concluída ⇆ pendente (registra/limpa completed_at). */
export async function toggleTaskDone(id) {
  const cur = await db.tasks.get(id)
  if (!cur) return
  const done = cur.status !== 'done'
  return updateTask(id, { status: done ? 'done' : 'pending', completed_at: done ? nowISO() : null })
}

/** Atalho de "alterar a data" (reagendar). */
export async function rescheduleTask(id, due_date) {
  return updateTask(id, { due_date: due_date || null })
}

export async function deleteTask(id) {
  await db.tasks.delete(id)
  await enqueue('task', 'upsert', { id, _deleted: true }, id)
  flushOutbox()
}

// ---------------- Sessões ----------------
async function persistSession(row) {
  await db.study_sessions.put(row)
  await enqueue('session', 'upsert', row, row.id)
  flushOutbox()
  return row
}

export async function startSession(course_id, note_id = null, pomodoro = 'off', discipline_id = null) {
  const row = {
    id: uid(), course_id, discipline_id: discipline_id || null, status: 'running',
    started_at: nowISO(), ended_at: null,
    focus_seconds: 0, last_resumed_at: nowISO(),
    note_id: note_id || null, pomodoro, created_at: nowISO()
  }
  // `pomodoro` é só do cliente (config da UI); o D1 ignora colunas desconhecidas no upsert.
  return persistSession(row)
}

/**
 * Descarta uma sessão (botão "Descartar" ao fim da sessão): apaga o registro sem
 * conceder XP nem entrar no histórico. A nota vinculada é preservada (vive em Notas).
 */
export async function discardSession(id) {
  await db.study_sessions.delete(id)
  await enqueue('session', 'delete', { id }, id)
  flushOutbox()
}

export async function pauseSession(id) {
  const s = await db.study_sessions.get(id)
  if (!s || s.status !== 'running') return s
  const elapsed = Math.floor((Date.now() - new Date(s.last_resumed_at).getTime()) / 1000)
  return persistSession({ ...s, status: 'paused', focus_seconds: s.focus_seconds + Math.max(0, elapsed), last_resumed_at: null })
}

export async function resumeSession(id) {
  const s = await db.study_sessions.get(id)
  if (!s || s.status !== 'paused') return s
  return persistSession({ ...s, status: 'running', last_resumed_at: nowISO() })
}

export async function completeSession(id, note_id = null) {
  const s = await db.study_sessions.get(id)
  if (!s) return null
  let focus = s.focus_seconds
  if (s.status === 'running' && s.last_resumed_at) {
    focus += Math.max(0, Math.floor((Date.now() - new Date(s.last_resumed_at).getTime()) / 1000))
  }
  const row = { ...s, status: 'completed', ended_at: nowISO(), focus_seconds: focus, last_resumed_at: null, note_id: note_id ?? s.note_id }
  return persistSession(row)
}

/**
 * Apaga TODOS os dados locais (Dexie) deste dispositivo: cursos, metas, sessões, notas,
 * conquistas e a fila de sincronização. Zera a gamificação. Mantém `settings` (tema/token).
 * Use para "começar do zero" — combine com o reset do D1 (npm run db:reset[:remote]).
 */
export async function wipeLocalData() {
  await db.transaction('rw', [db.courses, db.goals, db.study_sessions, db.notes, db.achievements, db.outbox, db.gamification, db.note_images, db.tasks, db.review_items, db.review_logs, db.disciplines, db.discipline_lessons, db.files], async () => {
    await Promise.all([
      db.courses.clear(), db.goals.clear(), db.study_sessions.clear(),
      db.notes.clear(), db.achievements.clear(), db.outbox.clear(), db.note_images.clear(), db.tasks.clear(),
      db.review_items.clear(), db.review_logs.clear(),
      db.disciplines.clear(), db.discipline_lessons.clear(), db.files.clear()
    ])
    await db.gamification.put({ id: 1, xp_total: 0, streak_count: 0, streak_last_day: null, updated_at: nowISO() })
  })
}

/** Segundos efetivos AO VIVO (sobrevive a refresh: recomputa de started/last_resumed). */
export function liveFocusSeconds(s) {
  if (!s) return 0
  if (s.status === 'running' && s.last_resumed_at) {
    return s.focus_seconds + Math.max(0, Math.floor((Date.now() - new Date(s.last_resumed_at).getTime()) / 1000))
  }
  return s.focus_seconds
}
