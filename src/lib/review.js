/**
 * Revisão — montagem da fila do dia, contagens e a meta diária.
 *
 * Regras de convivência com o resto do app:
 *  · O dia é sempre a CHAVE DE DIA local de SP ('YYYY-MM-DD', ver time.js) —
 *    mesmo critério da Agenda e do streak de sessões.
 *  · A meta de revisão é SEPARADA das metas de curso (minutes_per_week): ela é
 *    diária, vale para o app inteiro e mora em `settings.review_goal_items`.
 *  · Nada aqui escreve no banco; é tudo função pura sobre o que veio do Dexie.
 *
 * A meta é em ITENS, não em minutos, e é ela que define o tamanho da fila.
 * Motivo: o baralho inteiro vence de uma vez (uma leva de backfill cria centenas
 * de itens todos com `due_date` = hoje). Com meta em minutos a tela anunciava
 * "564 para hoje" — número que ninguém encara e que não diz quando acaba. Com
 * meta em itens a fila do dia TEM tamanho: abre, vê 40, termina, e o resto volta
 * nos próximos dias. O tempo continua sendo medido e registrado (vira sessão de
 * estudo e XP), só não é mais o alvo.
 */
import { localDayKey, dayDiff, addDays } from './time.js'
import { parseTags } from './graph.js'
import { tagStems, fold } from './similarity.js'

/** Meta diária padrão, em itens (~25 min de revisão na maioria dos baralhos). */
export const DEFAULT_GOAL_ITEMS = 40
/** Opções oferecidas no atalho da tela (Configurações tem o controle fino). */
export const GOAL_PRESETS = [20, 40, 60, 80]
/** Teto duro de uma sessão, mesmo com meta alta. */
export const SESSION_CAP = 200
/**
 * Fatia mínima de itens inéditos por sessão. Sem ela, um dia com muita coisa
 * vencida seria 100% repetição e o baralho novo nunca começaria a andar.
 */
export const NEW_MIN = 4
/** Fila extra oferecida quando a meta do dia JÁ foi batida e a pessoa quer mais. */
export const EXTRA_BLOCK = 10

export const KIND_LABEL = { question: 'Questão', flashcard: 'Flashcard' }

/** O item está disponível para estudo hoje? */
export function isDue(item, todayKey = localDayKey()) {
  if (!item || item.suspended) return false
  return !item.due_date || item.due_date <= todayKey
}

/** Item que a pessoa vem errando (usado para destacar "pontos fracos"). */
export const isWeak = (item) => (item?.lapses || 0) >= 2 || item?.last_grade === 0

/**
 * Prioridade dentro da fila. Menor = aparece antes.
 *  1. o que foi errado agora há pouco (intervalo 0 / última nota "errei");
 *  2. o mais atrasado;
 *  3. o que a pessoa mais erra historicamente (lapses).
 * Assim "errado é revisado com mais frequência" vale também DENTRO da sessão,
 * não só no agendamento entre dias.
 */
function priority(item, todayKey) {
  const overdue = item.due_date ? -dayDiff(item.due_date, todayKey) : 0 // negativo = mais atrasado
  const relearning = item.state === 'learning' || item.last_grade === 0 ? -1000 : 0
  return relearning + overdue - (item.lapses || 0) * 3
}

/** Fisher-Yates numa cópia (não mexe no array que veio do Dexie). */
function shuffle(list) {
  const a = [...list]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

/**
 * Quantos itens a sessão que começa agora deve ter: a meta menos o que já foi
 * respondido hoje. Com a meta batida ainda se pode revisar — mas em bloco curto
 * (`EXTRA_BLOCK`), não o baralho inteiro.
 */
export function dailyLimit(goalItems = DEFAULT_GOAL_ITEMS, doneToday = 0) {
  const goal = Math.max(1, Math.round(goalItems))
  return Math.max(EXTRA_BLOCK, goal - Math.max(0, doneToday))
}

/**
 * Monta a fila da sessão. Vencidos primeiro (por prioridade), inéditos
 * SORTEADOS e intercalados de 4 em 4 — misturar mantém a sessão variada e evita
 * o bloco de cartas inéditas seguidas, que é onde a pessoa desiste.
 *
 * O sorteio dos inéditos é o que faz o baralho grande funcionar: com 500 itens
 * criados no mesmo minuto, a ordem "natural" é a ordem de geração (nota por
 * nota) e a pessoa passaria uma semana inteira na primeira aula.
 */
export function buildQueue(
  items,
  { courseId = null, kind = null, noteIds = null, todayKey = localDayKey(), limit = DEFAULT_GOAL_ITEMS } = {}
) {
  const cap = Math.max(1, Math.min(SESSION_CAP, Math.round(limit)))
  const pool = (items || []).filter((it) => {
    if (!isDue(it, todayKey)) return false
    if (courseId && it.course_id !== courseId) return false
    if (kind && it.kind !== kind) return false
    // Filtro por ASSUNTO: chega como o conjunto de notas do tópico (a tag mora na
    // nota, não no item — ver `buildTopics`).
    if (noteIds && !noteIds.has(it.note_id)) return false
    return true
  })

  const fresh = shuffle(pool.filter((it) => it.state === 'new'))
  const due = pool.filter((it) => it.state !== 'new').sort((a, b) => priority(a, todayKey) - priority(b, todayKey))

  // Divisão das vagas: o que sobra depois dos vencidos vai para os inéditos,
  // garantida a reserva mínima de novidade.
  const reserve = Math.min(NEW_MIN, fresh.length, cap)
  const newCount = Math.min(fresh.length, Math.max(reserve, cap - due.length))
  const picked = fresh.slice(0, newCount)
  const dueList = due.slice(0, Math.max(0, cap - newCount))

  const out = []
  let f = 0
  for (let i = 0; i < dueList.length; i++) {
    out.push(dueList[i])
    if (f < picked.length && (i + 1) % 4 === 0) out.push(picked[f++])
  }
  while (f < picked.length) out.push(picked[f++])
  return out.slice(0, cap)
}

/** Painel da tela: quanto tem para hoje, quanto é novidade, quanto está atrasado. */
export function dueCounts(items, todayKey = localDayKey()) {
  const c = { total: 0, due: 0, novos: 0, atrasados: 0, questions: 0, flashcards: 0, fracos: 0 }
  for (const it of items || []) {
    if (it.suspended) continue
    c.total++
    if (isWeak(it)) c.fracos++
    if (!isDue(it, todayKey)) continue
    c.due++
    if (it.state === 'new') c.novos++
    else if (it.due_date && it.due_date < todayKey) c.atrasados++
    if (it.kind === 'question') c.questions++
    else c.flashcards++
  }
  return c
}

/** Agrega os registros de resposta por dia ('YYYY-MM-DD' → { seconds, count, correct }). */
export function statsByDay(logs) {
  const map = new Map()
  for (const l of logs || []) {
    const day = l.day
    if (!day) continue
    const cur = map.get(day) || { seconds: 0, count: 0, correct: 0, hard: 0 }
    cur.seconds += l.seconds || 0
    cur.count++
    if (l.correct === 1 || l.grade >= 2) cur.correct++
    if (l.grade <= 1) cur.hard++
    map.set(day, cur)
  }
  return map
}

/**
 * Resumo do dia corrente (alimenta o anel de progresso da meta).
 * `ratio`/`met` olham a CONTAGEM de itens; os minutos continuam aqui porque o
 * tempo vira sessão de estudo (XP e streak do app), só não é mais o alvo.
 */
export function todayStats(logs, goalItems = DEFAULT_GOAL_ITEMS, todayKey = localDayKey()) {
  const d = statsByDay(logs).get(todayKey) || { seconds: 0, count: 0, correct: 0, hard: 0 }
  const goal = Math.max(1, Math.round(goalItems))
  return {
    seconds: d.seconds,
    minutes: Math.round(d.seconds / 60),
    count: d.count,
    correct: d.correct,
    accuracy: d.count ? Math.round((d.correct / d.count) * 100) : null,
    ratio: Math.min(1, d.count / goal),
    met: d.count >= goal,
    remaining: Math.max(0, goal - d.count)
  }
}

/**
 * Série diária de acerto dos últimos `days` dias (o histórico do índice).
 *
 * Dia sem resposta vem com `accuracy: null`, não com zero: um domingo em que não
 * se revisou não é um domingo em que se errou tudo — e desenhar zero ali faria a
 * curva despencar por descanso. Quem desenha decide como mostrar o buraco.
 */
export function accuracyHistory(logs, days = 30, todayKey = localDayKey()) {
  const byDay = statsByDay(logs)
  const out = []
  for (let i = days - 1; i >= 0; i--) {
    const day = addDays(todayKey, -i)
    const d = byDay.get(day)
    const count = d?.count || 0
    out.push({
      day,
      count,
      correct: d?.correct || 0,
      accuracy: count ? Math.round((d.correct / count) * 100) : null
    })
  }
  return out
}

/** Agrega uma fatia do histórico (acerto ponderado por ITENS, não média de médias). */
function aggregate(rows) {
  const count = rows.reduce((a, r) => a + r.count, 0)
  const correct = rows.reduce((a, r) => a + r.correct, 0)
  return { count, correct, accuracy: count ? Math.round((correct / count) * 100) : null }
}

/**
 * Resumo do histórico: janela recente, janela anterior e a diferença entre elas.
 * A comparação é ponderada pelo número de itens — um dia de 3 respostas não pode
 * pesar o mesmo que um dia de 60 só por ser um dia.
 */
export function accuracySummary(history, window = 7) {
  const recent = aggregate(history.slice(-window))
  const previous = aggregate(history.slice(-window * 2, -window))
  return {
    recent,
    previous,
    total: aggregate(history),
    delta: recent.accuracy != null && previous.accuracy != null ? recent.accuracy - previous.accuracy : null,
    activeDays: history.filter((d) => d.count > 0).length
  }
}

/**
 * ASSUNTOS — os filtros derivados das tags das notas.
 *
 * O item de revisão não tem tag; quem tem é a nota que o gerou. Então o assunto
 * é sempre "as notas que carregam esta tag" → os itens dessas notas.
 *
 * As tags são agrupadas por RADICAL (mesmo `stem` de pt-BR usado no Grafo), não
 * por string exata: a IA etiqueta cada nota no vácuo e "modelo de dados" /
 * "modelos de dados" viravam dois assuntos com metade do material cada. O rótulo
 * exibido é a grafia mais frequente do grupo.
 */
export function buildTopics(notes = [], items = [], { limit = 30 } = {}) {
  const groups = new Map() // radical → { labels: Map<grafia, freq>, noteIds: Set }
  for (const n of notes || []) {
    for (const tag of parseTags(n.tags)) {
      const stems = [...tagStems(tag)].sort()
      const key = stems.length ? stems.join('~') : fold(tag).trim()
      if (!key) continue
      let g = groups.get(key)
      if (!g) { g = { key, labels: new Map(), noteIds: new Set() }; groups.set(key, g) }
      const label = tag.trim().toLowerCase()
      g.labels.set(label, (g.labels.get(label) || 0) + 1)
      g.noteIds.add(n.id)
    }
  }

  const perNote = new Map()
  for (const it of items || []) {
    if (it.suspended || !it.note_id) continue
    perNote.set(it.note_id, (perNote.get(it.note_id) || 0) + 1)
  }

  const out = []
  for (const g of groups.values()) {
    let count = 0
    for (const id of g.noteIds) count += perNote.get(id) || 0
    if (!count) continue // assunto sem material de revisão não vira filtro
    const [label] = [...g.labels.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]
    out.push({ key: g.key, label, notes: g.noteIds.size, items: count, noteIds: g.noteIds })
  }
  return out.sort((a, b) => b.items - a.items || a.label.localeCompare(b.label)).slice(0, limit)
}

/**
 * Streak da META de revisão: dias consecutivos (até hoje ou ontem) em que a
 * pessoa respondeu os N itens. É deliberadamente diferente do streak de sessões —
 * lá basta estudar, aqui é preciso CUMPRIR a meta diária.
 */
export function reviewStreak(logs, goalItems = DEFAULT_GOAL_ITEMS, todayKey = localDayKey()) {
  const goal = Math.max(1, Math.round(goalItems))
  const days = [...statsByDay(logs).entries()]
    .filter(([, v]) => v.count >= goal)
    .map(([k]) => k)
    .sort()
    .reverse()
  if (!days.length) return 0
  const gap = dayDiff(days[0], todayKey)
  if (gap > 1) return 0 // quebrou (último dia batido foi anteontem ou antes)
  let streak = 1
  for (let i = 1; i < days.length; i++) {
    if (dayDiff(days[i], days[i - 1]) === 1) streak++
    else break
  }
  return streak
}

/**
 * Previsão dos próximos dias (quantos itens vencem em cada um) — mini-gráfico.
 * Com `goalItems`, o dia 0 é limitado à meta: o que vence hoje além dela não é
 * carga de hoje, é fila esperando — pôr 500 na primeira barra achataria todas as
 * outras e anunciaria um dia que não vai acontecer.
 */
export function forecast(items, days = 14, todayKey = localDayKey(), goalItems = null) {
  const out = Array.from({ length: days }, () => 0)
  for (const it of items || []) {
    if (it.suspended) continue
    const diff = it.due_date ? dayDiff(todayKey, it.due_date) : 0
    const idx = Math.max(0, Math.min(days - 1, diff))
    out[idx]++
  }
  if (goalItems) out[0] = Math.min(out[0], Math.max(1, Math.round(goalItems)))
  return out
}

/**
 * Em quantos dias o que ainda não foi visto passa pelo menos uma vez, no ritmo
 * da meta. Responde na tela a pergunta que o número grande cria: "e o resto?".
 */
export function daysToClear(pendingNew, goalItems = DEFAULT_GOAL_ITEMS) {
  const goal = Math.max(1, Math.round(goalItems))
  return Math.ceil(Math.max(0, pendingNew) / goal)
}

/** Embaralha as alternativas mantendo o índice da correta (Fisher-Yates). */
export function shuffleOptions(options, answerIndex) {
  const idx = options.map((_, i) => i)
  for (let i = idx.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[idx[i], idx[j]] = [idx[j], idx[i]]
  }
  return { options: idx.map((i) => options[i]), answerIndex: idx.indexOf(answerIndex) }
}

/** Lê `options` (JSON string no banco) de forma tolerante. */
export function parseOptions(raw) {
  if (Array.isArray(raw)) return raw
  try {
    const a = JSON.parse(raw || '[]')
    return Array.isArray(a) ? a.filter((x) => typeof x === 'string' && x.trim()) : []
  } catch { return [] }
}
