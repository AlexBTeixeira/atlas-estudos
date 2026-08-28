/**
 * Repetição espaçada (SM-2 adaptado) — o cérebro da tela de Revisão.
 *
 * Uma coisa só agenda TUDO: questão objetiva e flashcard compartilham o mesmo
 * estado (`interval_days`, `ease`, `reps`, `lapses`, `due_date`) porque a regra
 * que o autor pediu é a mesma nos dois casos — "errei/difícil volta logo, fácil
 * some por semanas". A diferença está só em COMO a nota chega aqui:
 *  · flashcard → a pessoa se autoavalia ao virar a carta (errei/difícil/médio/fácil);
 *  · questão   → a correção é objetiva; acertou vira "médio", errou vira "errei".
 *
 * Por que SM-2 e não algo mais moderno (FSRS): o app é local-first, single-user e
 * sem servidor de treino. SM-2 cabe em 60 linhas, é determinístico (dá para MOSTRAR
 * na tela o intervalo de cada botão antes de clicar) e não precisa de histórico
 * longo para calibrar. Sem `fuzz` aleatório de propósito — a prévia nos botões
 * seria mentira se o intervalo real variasse.
 */
import { addDays, localDayKey } from './time.js'

/** Escala de autoavaliação (a ordem é a que aparece na UI, do pior ao melhor). */
export const GRADES = [
  { value: 0, key: 'errei',   label: 'Errei',   hint: 'Volta ainda hoje' },
  { value: 1, key: 'dificil', label: 'Difícil', hint: 'Volta logo' },
  { value: 2, key: 'medio',   label: 'Médio',   hint: 'Intervalo normal' },
  { value: 3, key: 'facil',   label: 'Fácil',   hint: 'Some por mais tempo' }
]
export const GRADE_LABELS = Object.fromEntries(GRADES.map((g) => [g.value, g.label]))

const MIN_EASE = 1.3
const MAX_EASE = 2.9
const MAX_INTERVAL = 365
/** Quanto cada nota mexe na "facilidade" do item (fator multiplicador do intervalo). */
const EASE_DELTA = { 0: -0.22, 1: -0.15, 2: 0, 3: 0.1 }

const clampEase = (e) => Math.min(MAX_EASE, Math.max(MIN_EASE, Number(e) || 2.5))
const clampInterval = (i) => Math.min(MAX_INTERVAL, Math.max(0, Math.round(i)))

/**
 * Próximo intervalo em DIAS para uma nota.
 * `0` significa "de novo hoje" — o item continua vencido e volta na fila da
 * própria sessão. É o que faz errado/difícil ser revisado com mais frequência.
 */
export function nextInterval(item, grade) {
  const prev = Math.max(0, item?.interval_days || 0)
  const ease = clampEase(item?.ease)
  if (grade <= 0) return 0
  // Item novo (ou que acabou de ser errado): primeiros passos fixos e curtos.
  if (!prev || item?.state === 'new') return grade === 1 ? 1 : grade === 2 ? 2 : 4
  if (grade === 1) return clampInterval(Math.max(1, prev * 1.2))
  if (grade === 2) return clampInterval(Math.max(prev + 1, prev * ease))
  return clampInterval(Math.max(prev + 2, prev * ease * 1.35))
}

/**
 * Estado seguinte do item após a nota `grade` (0..3). Retorna só o PATCH —
 * quem grava é o repositório (que cuida do Dexie + outbox).
 */
export function schedule(item, grade, todayKey = localDayKey()) {
  const g = Math.max(0, Math.min(3, Number(grade) || 0))
  const interval = nextInterval(item, g)
  return {
    interval_days: interval,
    ease: clampEase((item?.ease ?? 2.5) + (EASE_DELTA[g] ?? 0)),
    reps: (item?.reps || 0) + 1,
    lapses: (item?.lapses || 0) + (g === 0 ? 1 : 0),
    state: interval === 0 ? 'learning' : 'review',
    due_date: addDays(todayKey, interval),
    last_grade: g,
    last_reviewed_at: new Date().toISOString()
  }
}

/**
 * Prévia dos quatro botões ("Errei · hoje", "Fácil · 12 d"): mostra ANTES do
 * clique o que cada resposta custa. Sem isso a autoavaliação vira chute.
 */
export function intervalPreview(item) {
  return GRADES.map((g) => {
    const days = nextInterval(item, g.value)
    return { ...g, days, label: g.label, when: days === 0 ? 'hoje' : days === 1 ? '1 d' : `${days} d` }
  })
}

/** Questão objetiva não tem autoavaliação: acertou = "médio", errou = "errei". */
export const gradeForAnswer = (correct) => (correct ? 2 : 0)

/** Item recém-criado (ainda não estudado): vence hoje, entra como "novo". */
export function freshState(todayKey = localDayKey()) {
  return {
    due_date: todayKey,
    interval_days: 0,
    ease: 2.5,
    reps: 0,
    lapses: 0,
    last_grade: null,
    last_reviewed_at: null,
    state: 'new',
    suspended: 0
  }
}
