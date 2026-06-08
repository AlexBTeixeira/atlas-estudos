/**
 * Tarefas (datas-limite de provas/trabalhos/entregas) — metadados e helpers
 * compartilhados (UI + lembretes). Os enums de string são estáveis (gravados em
 * D1/Dexie); os rótulos são pt-BR. Distinção visual por texto/forma, nunca por cor
 * (identidade sóbria Atlas v2).
 */
import { localDayKey, dayDiff, TZ } from './time.js'

export const TASK_KINDS = [
  { value: 'prova', label: 'Prova' },
  { value: 'trabalho', label: 'Trabalho' },
  { value: 'entrega', label: 'Entrega' },
  { value: 'leitura', label: 'Leitura' },
  { value: 'exercicios', label: 'Exercícios' },
  { value: 'outro', label: 'Outro' }
]

export const TASK_PRIORITIES = [
  { value: 'baixa', label: 'Baixa' },
  { value: 'media', label: 'Média' },
  { value: 'alta', label: 'Alta' }
]

const KIND_LABELS = Object.fromEntries(TASK_KINDS.map((k) => [k.value, k.label]))
const PRIORITY_LABELS = Object.fromEntries(TASK_PRIORITIES.map((p) => [p.value, p.label]))

export const taskKindLabel = (v) => KIND_LABELS[v] || ''
export const taskPriorityLabel = (v) => PRIORITY_LABELS[v] || ''

/** Janela (em dias) que conta como "vencimento próximo" para os lembretes/agrupamento. */
export const SOON_DAYS = 5

/**
 * Classifica uma data-limite ('YYYY-MM-DD') relativa a hoje:
 *  - 'none'    → sem data
 *  - 'overdue' → já passou (diff < 0)
 *  - 'today'   → vence hoje (diff === 0)
 *  - 'soon'    → vence em 1..SOON_DAYS dias
 *  - 'later'   → vence depois disso
 */
export function dueBucket(dueKey, todayKey = localDayKey()) {
  if (!dueKey) return 'none'
  const diff = dayDiff(todayKey, dueKey)
  if (diff < 0) return 'overdue'
  if (diff === 0) return 'today'
  if (diff <= SOON_DAYS) return 'soon'
  return 'later'
}

/** Rótulo curto e humano de vencimento ("HOJE", "AMANHÃ", "ATRASADA 2 D", "EM 3 D", "05 JUN"). */
export function dueMetaLabel(dueKey, todayKey = localDayKey()) {
  if (!dueKey) return 'SEM DATA'
  const diff = dayDiff(todayKey, dueKey)
  if (diff === 0) return 'HOJE'
  if (diff === 1) return 'AMANHÃ'
  if (diff === -1) return 'ATRASADA 1 D'
  if (diff < 0) return `ATRASADA ${-diff} D`
  if (diff <= SOON_DAYS) return `EM ${diff} D`
  return formatDateKey(dueKey)
}

/** 'YYYY-MM-DD' → "05 JUN" (mês abreviado pt-BR, maiúsculo). */
export function formatDateKey(dueKey) {
  if (!dueKey) return ''
  const [y, m, d] = dueKey.split('-').map(Number)
  // 12:00Z evita salto de dia por fuso ao formatar.
  const date = new Date(Date.UTC(y, m - 1, d, 12))
  return new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, day: '2-digit', month: 'short' })
    .format(date).replace('.', '').toUpperCase()
}

/** 'YYYY-MM-DD' → "Seg, 09 jun" (rótulo de cabeçalho de dia). */
export function formatDayHeading(dueKey) {
  if (!dueKey) return ''
  const [y, m, d] = dueKey.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d, 12))
  return new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, weekday: 'short', day: '2-digit', month: 'short' })
    .format(date).replace(/\./g, '')
}

const PRIORITY_RANK = { alta: 0, media: 1, baixa: 2 }

/**
 * Ordena tarefas para a lista: sem data por último; senão por data crescente,
 * desempatando por prioridade (alta primeiro) e título.
 */
export function compareTasks(a, b) {
  const ad = a.due_date || '9999-12-31'
  const bd = b.due_date || '9999-12-31'
  if (ad !== bd) return ad < bd ? -1 : 1
  const pa = PRIORITY_RANK[a.priority] ?? 1
  const pb = PRIORITY_RANK[b.priority] ?? 1
  if (pa !== pb) return pa - pb
  return (a.title || '').localeCompare(b.title || '', 'pt-BR')
}

/**
 * Separa as tarefas PENDENTES relevantes para lembrete: atrasadas e vencendo nos
 * próximos SOON_DAYS dias (inclui hoje). Ignora concluídas e sem data.
 */
export function splitReminders(tasks, todayKey = localDayKey()) {
  const overdue = []
  const soon = []
  for (const t of tasks || []) {
    if (t.status === 'done' || !t.due_date) continue
    const b = dueBucket(t.due_date, todayKey)
    if (b === 'overdue') overdue.push(t)
    else if (b === 'today' || b === 'soon') soon.push(t)
  }
  return { overdue, soon }
}

/** Mensagem pt-BR concisa para o toast de lembrete (ou null se nada a avisar). */
export function reminderMessage({ overdue, soon }) {
  const parts = []
  if (overdue.length) parts.push(`${overdue.length} ${overdue.length === 1 ? 'tarefa atrasada' : 'tarefas atrasadas'}`)
  if (soon.length) parts.push(`${soon.length} ${soon.length === 1 ? 'vence' : 'vencem'} em até ${SOON_DAYS} dias`)
  if (!parts.length) return null
  return '📌 ' + parts.join(' · ')
}
