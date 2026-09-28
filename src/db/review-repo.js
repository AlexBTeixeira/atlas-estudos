import { db, uid, nowISO, getSetting, setSetting } from './db.js'
import { api, enqueue, flushOutbox } from '../api/client.js'
import { schedule, freshState } from '../lib/srs.js'
import { onSessionCompleted } from '../lib/gamification.js'
import { localDayKey, addDays } from '../lib/time.js'
import { DEFAULT_GOAL_ITEMS } from '../lib/review.js'

/**
 * Repositório da REVISÃO (questões objetivas + flashcards), no mesmo contrato
 * local-first do resto do app: grava no Dexie primeiro, enfileira no outbox e
 * deixa o `flushOutbox` subir quando houver rede.
 *
 * Duas diferenças em relação a notas/tarefas, ambas de propósito:
 *  · A geração por IA de uma nota nasce em LOTE (~15 itens). Vai como um único
 *    item de outbox (`review_item:bulk`), não 15 — senão uma nota grande enche
 *    a fila de sincronização sozinha.
 *  · `answerItem` não dá flush a cada resposta. Numa sessão de 30 min são ~60
 *    respostas; martelar o Worker a cada carta atrapalharia o ritmo da revisão.
 *    O flush vem no fim da sessão (`flushReview`), e o Dexie já garante que nada
 *    se perde no caminho.
 */

/** Quantos dias de histórico de respostas o cliente mantém sincronizados. */
const LOG_WINDOW_DAYS = 180

/**
 * Meta diária em ITENS (ver o cabeçalho de `lib/review.js` para o porquê).
 * A chave é nova de propósito: a antiga (`review_goal_minutes`) guardava minutos
 * e reaproveitá-la faria "30" virar 30 itens sem que ninguém tivesse escolhido.
 */
export const REVIEW_GOAL_KEY = 'review_goal_items'

export async function getReviewGoal() {
  const v = Number(await getSetting(REVIEW_GOAL_KEY, DEFAULT_GOAL_ITEMS))
  return Number.isFinite(v) && v > 0 ? v : DEFAULT_GOAL_ITEMS
}
export async function setReviewGoal(itemsPerDay) {
  const n = Math.max(5, Math.min(200, Math.round(Number(itemsPerDay) || DEFAULT_GOAL_ITEMS)))
  await setSetting(REVIEW_GOAL_KEY, n)
  return n
}

/* ---------------- Descida (pull) ---------------- */

/**
 * Traz itens e histórico do servidor e funde no Dexie.
 * Itens: last-write-wins por `updated_at` — o agendamento local mais recente
 * (a resposta que a pessoa acabou de dar) nunca é derrubado pela versão antiga.
 * Logs: append-only, `put` por id é idempotente.
 */
export async function pullReview() {
  let items, logs
  try {
    ;[items, logs] = await Promise.all([
      api.getReviewItems(),
      api.getReviewLogs(addDays(localDayKey(), -LOG_WINDOW_DAYS))
    ])
  } catch {
    return // servidor indisponível: revisão segue 100% local
  }
  await db.transaction('rw', db.review_items, db.review_logs, async () => {
    for (const it of items || []) {
      const local = await db.review_items.get(it.id)
      if (!local || (local.updated_at || '') <= (it.updated_at || '')) await db.review_items.put(it)
    }
    for (const l of logs || []) await db.review_logs.put(l)
  })
}

/* ---------------- Criação ---------------- */

/** Normaliza um item vindo da IA ou do formulário manual para o formato do banco. */
function makeItem(
  { note_id = null, course_id = null, discipline_id = null, kind, front, back = null, options = [], answer_index = null, source = 'ia' },
  todayKey
) {
  return {
    id: uid(),
    note_id,
    course_id,
    discipline_id,
    kind: kind === 'question' ? 'question' : 'flashcard',
    front: String(front || '').trim(),
    back: back != null ? String(back).trim() : null,
    options: JSON.stringify(Array.isArray(options) ? options : []),
    answer_index: answer_index != null ? Number(answer_index) : null,
    source,
    ...freshState(todayKey),
    created_at: nowISO(),
    updated_at: nowISO()
  }
}

/** Grava um lote de itens (o resultado de uma geração) numa tacada só. */
export async function saveReviewItems(rows) {
  const list = (rows || []).filter((r) => r.front)
  if (!list.length) return []
  await db.review_items.bulkPut(list)
  await enqueue('review_item', 'bulk', { items: list }, list[0].id)
  flushOutbox()
  return list
}

/**
 * Gera questões e flashcards de UMA nota pela IA e grava.
 *
 * `replace: true` (o padrão do botão "Regerar") apaga os itens que a IA tinha
 * criado antes para aquela nota — e SÓ esses: item criado à mão (`source:'manual'`)
 * é preservado, porque foi trabalho da pessoa, não do modelo.
 */
export async function generateReviewForNote(note, { replace = false } = {}) {
  if (!note) throw new Error('Nota inexistente.')
  const source = stripImages(note.enriched_text || note.original_text || '')
  if (source.trim().length < 120) throw new Error('Nota curta demais para gerar revisão.')

  const draft = await api.reviewItems({ text: source.slice(0, 12000), title: note.title })
  const todayKey = localDayKey()
  const rows = [
    ...(draft.questions || []).map((q) =>
      makeItem(
        {
          note_id: note.id,
          course_id: note.course_id || null,
          discipline_id: note.discipline_id || null,
          kind: 'question',
          front: q.front,
          back: q.back,
          options: q.options,
          answer_index: q.answer_index
        },
        todayKey
      )
    ),
    ...(draft.flashcards || []).map((f) =>
      makeItem(
        { note_id: note.id, course_id: note.course_id || null, discipline_id: note.discipline_id || null, kind: 'flashcard', front: f.front, back: f.back },
        todayKey
      )
    )
  ]
  if (!rows.length) throw new Error('A IA não devolveu itens válidos.')

  if (replace) await deleteAiItemsOfNote(note.id)
  await saveReviewItems(rows)
  return { questions: draft.questions?.length || 0, flashcards: draft.flashcards?.length || 0 }
}

/** Remove só os itens gerados por IA de uma nota (mantém os manuais). */
async function deleteAiItemsOfNote(noteId) {
  const old = await db.review_items.where('note_id').equals(noteId).toArray()
  const doomed = old.filter((i) => i.source !== 'manual')
  if (!doomed.length) return
  await db.review_items.bulkDelete(doomed.map((i) => i.id))
  for (const i of doomed) await enqueue('review_item', 'upsert', { id: i.id, _deleted: true }, i.id)
}

/* ---------------- Resposta / agendamento ---------------- */

/**
 * Registra a resposta de um item: reagenda (SM-2, ver lib/srs.js) e grava o log
 * que alimenta a meta diária em minutos.
 *
 * `seconds` é limitado a 120 por item: se a pessoa deixa a aba aberta no almoço,
 * a meta de 30 min não pode ser "batida" por um flashcard esquecido na tela.
 */
export async function answerItem(item, grade, { seconds = 0, correct = null } = {}) {
  const todayKey = localDayKey()
  const patch = schedule(item, grade, todayKey)
  const row = { ...item, ...patch, updated_at: nowISO() }
  const log = {
    id: uid(),
    item_id: item.id,
    note_id: item.note_id || null,
    course_id: item.course_id || null,
    kind: item.kind,
    grade: patch.last_grade,
    correct: correct == null ? null : correct ? 1 : 0,
    seconds: Math.max(0, Math.min(120, Math.round(seconds))),
    day: todayKey,
    rated_at: nowISO()
  }

  await db.transaction('rw', db.review_items, db.review_logs, async () => {
    await db.review_items.put(row)
    await db.review_logs.put(log)
  })
  // Sem flush aqui: sobe em bloco no fim da sessão (ver `flushReview`).
  await enqueue('review_item', 'upsert', row, row.id)
  await enqueue('review_log', 'insert', log, log.id)
  return { item: row, log }
}

/** Fim da sessão de revisão: empurra tudo o que foi respondido. */
export function flushReview() {
  return flushOutbox()
}

/** Tempo mínimo para a revisão virar sessão de estudo (menos que isso é ruído). */
const MIN_SESSION_SECONDS = 120

/**
 * Registra a revisão como SESSÃO DE ESTUDO concluída — é o que faz o tempo de
 * revisão contar igual ao tempo de aula: XP (1/min), streak diário, metas
 * semanais do curso e o histórico do painel.
 *
 * `study_sessions.course_id` é NOT NULL no D1, então a sessão é atribuída ao
 * curso onde a pessoa passou MAIS tempo nesta rodada. Fatiar em uma sessão por
 * curso seria "mais correto" e encheria o histórico de sessões de 3 minutos;
 * uma sessão só, no curso dominante, é a leitura honesta de "revisei isto hoje".
 * Sem nenhum item com curso (itens soltos), não vira sessão — só o log de
 * revisão, que já sustenta a meta diária.
 */
export async function logReviewSession({ seconds = 0, courseSeconds = {} } = {}) {
  const total = Math.max(0, Math.round(seconds))
  if (total < MIN_SESSION_SECONDS) return null
  const [courseId] = Object.entries(courseSeconds)
    .filter(([id]) => id && id !== 'null')
    .sort((a, b) => b[1] - a[1])[0] || []
  if (!courseId) return null

  const row = {
    id: uid(),
    course_id: courseId,
    status: 'completed',
    started_at: new Date(Date.now() - total * 1000).toISOString(),
    ended_at: nowISO(),
    focus_seconds: total,
    note_id: null,
    origin: 'revisao', // só no cliente (o D1 ignora coluna desconhecida no upsert)
    created_at: nowISO()
  }
  await db.study_sessions.put(row)
  await enqueue('session', 'upsert', row, row.id)
  flushOutbox()
  const { xpGained, achievements } = await onSessionCompleted(row)
  return { session: row, xpGained, achievements }
}

/* ---------------- Manutenção ---------------- */

export async function updateReviewItem(id, patch) {
  const cur = await db.review_items.get(id)
  if (!cur) return null
  const row = { ...cur, ...patch, updated_at: nowISO() }
  await db.review_items.put(row)
  await enqueue('review_item', 'upsert', row, id)
  flushOutbox()
  return row
}

/** Tira o item de circulação sem perder o histórico (item ruim/repetido). */
export const suspendReviewItem = (id, on = true) => updateReviewItem(id, { suspended: on ? 1 : 0 })

export async function deleteReviewItem(id) {
  await db.review_items.delete(id)
  await enqueue('review_item', 'upsert', { id, _deleted: true }, id)
  flushOutbox()
}

/** Zera o agendamento (volta a ser "novo") — útil quando a nota muda muito. */
export const resetReviewItem = (id) => updateReviewItem(id, freshState(localDayKey()))

/** Apaga os itens de uma nota excluída (chamado por `deleteNote`). */
export async function deleteReviewItemsOfNote(noteId) {
  const rows = await db.review_items.where('note_id').equals(noteId).toArray()
  if (!rows.length) return
  await db.review_items.bulkDelete(rows.map((r) => r.id))
  for (const r of rows) await enqueue('review_item', 'upsert', { id: r.id, _deleted: true }, r.id)
}

/**
 * Mantém `course_id` (e `discipline_id`, quando informado) do item alinhado ao
 * da nota — a pessoa pode revincular depois. `disciplineId` ausente = não mexe.
 */
export async function syncItemsCourse(noteId, courseId, disciplineId) {
  const rows = await db.review_items.where('note_id').equals(noteId).toArray()
  for (const r of rows) {
    const patch = {}
    if ((r.course_id || null) !== (courseId || null)) patch.course_id = courseId || null
    if (disciplineId !== undefined && (r.discipline_id || null) !== (disciplineId || null)) patch.discipline_id = disciplineId || null
    if (Object.keys(patch).length) await updateReviewItem(r.id, patch)
  }
}

/* ---------------- Backfill (notas que já existem) ---------------- */

/** Notas com conteúdo suficiente e AINDA sem nenhum item de revisão. */
export async function notesMissingReview() {
  const [notes, items] = await Promise.all([db.notes.toArray(), db.review_items.toArray()])
  const withItems = new Set(items.map((i) => i.note_id).filter(Boolean))
  return notes.filter(
    (n) => !withItems.has(n.id) && stripImages(n.enriched_text || n.original_text || '').trim().length >= 120
  )
}

/**
 * Gera revisão para TODAS as notas que ainda não têm — o "primeiro momento" que
 * o autor pediu. Sequencial e espaçado (~3,4 s): o proxy aceita `AI_RATE_LIMIT`
 * (20/min por IP, bucket próprio `review:<ip>`) e esse ritmo fica abaixo do teto.
 * Um 429 interrompe o lote em vez de martelar o Worker.
 *
 * `onProgress({ done, total, title })` alimenta a barra em Configurações.
 */
export async function backfillReviewItems({ onProgress, delayMs = 3400, shouldStop } = {}) {
  const pending = await notesMissingReview()
  const total = pending.length
  let notes = 0
  let questions = 0
  let flashcards = 0
  let failed = 0
  let stopped = false

  for (let i = 0; i < pending.length; i++) {
    if (shouldStop?.()) { stopped = true; break }
    const n = pending[i]
    onProgress?.({ done: i, total, title: n.title })
    try {
      const r = await generateReviewForNote(n)
      notes++
      questions += r.questions
      flashcards += r.flashcards
    } catch (e) {
      failed++
      if (String(e?.message || '').startsWith('429')) { stopped = true; break }
    }
    if (i < pending.length - 1) await new Promise((r) => setTimeout(r, delayMs))
  }

  onProgress?.({ done: notes + failed, total, title: null })
  return { total, notes, questions, flashcards, failed, stopped }
}

/**
 * Tira as imagens do texto antes de mandar à IA: o placeholder `![alt]({{IMG_x}})`
 * não é conteúdo estudável e só gastaria contexto (o base64 nem vai junto).
 */
export function stripImages(text) {
  return (text || '').replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
}
