import { db, ensureGamification, nowISO } from '../db/db.js'
import { localDayKey, dayDiff, currentWeekRange } from './time.js'

/**
 * Regras de gamificação (ESPEC §4.6), ajustáveis pelo autor.
 * - XP: +round(focus_seconds/60) ao concluir sessão (1 XP por minuto focado).
 * - Streak: ≥1 sessão concluída no dia conta; consecutivos incrementam; pular quebra (→1).
 * - Conquistas: desbloqueio é momento especial (badge "acende" no degradê).
 */

export const ACHIEVEMENTS = {
  primeira_sessao:            { title: 'Primeira sessão',        glyph: 'dot',     hint: 'Concluiu a primeira sessão de estudo.' },
  streak_7:                   { title: 'Semana de fogo',         glyph: 'star',    hint: '7 dias seguidos de estudo.' },
  streak_30:                  { title: 'Mês implacável',         glyph: 'diamond', hint: '30 dias seguidos de estudo.' },
  '10h_curso':                { title: '10 horas num curso',     glyph: 'circle',  hint: 'Acumulou 10 h de foco num único curso.' },
  primeira_nota_enriquecida:  { title: 'Enriquecedor',          glyph: 'leaf',    hint: 'Enriqueceu a primeira nota com IA.' },
  primeira_exportacao_notion: { title: 'Exportador',            glyph: 'square',  hint: 'Exportou a primeira nota pro Notion.' },
  primeira_revisao:           { title: 'Primeira revisão',       glyph: 'triangle', hint: 'Respondeu a primeira sessão de revisão espaçada.' },
  meta_revisao_batida:        { title: 'Meta de revisão',        glyph: 'bag',     hint: 'Cumpriu a meta diária de revisão (itens do dia).' }
}

async function unlock(slug, bag) {
  const existing = await db.achievements.get(slug)
  if (existing) return
  const row = { id: slug, unlocked_at: nowISO() }
  await db.achievements.put(row)
  bag.push({ slug, ...ACHIEVEMENTS[slug] })
}

/**
 * Aplica regras ao CONCLUIR uma sessão. Retorna { xpGained, achievements[] }
 * para a UI celebrar ("+N XP. Bom foco." e badges que acenderam).
 */
export async function onSessionCompleted(session) {
  const g = await ensureGamification()
  const today = localDayKey()
  const xpGained = Math.round((session.focus_seconds || 0) / 60)

  // XP
  let xp_total = g.xp_total + xpGained

  // Streak
  let streak_count = g.streak_count
  let streak_last_day = g.streak_last_day
  if (g.streak_last_day !== today) {
    const gap = g.streak_last_day ? dayDiff(g.streak_last_day, today) : null
    if (gap === 1) streak_count = g.streak_count + 1
    else streak_count = 1 // primeiro dia ou pulou um dia
    streak_last_day = today
  }

  await db.gamification.put({ id: 1, xp_total, streak_count, streak_last_day, updated_at: nowISO() })

  // Conquistas
  const unlocked = []
  await unlock('primeira_sessao', unlocked)
  if (streak_count >= 7) await unlock('streak_7', unlocked)
  if (streak_count >= 30) await unlock('streak_30', unlocked)

  // 10h num único curso (soma de focus_seconds de sessões concluídas do curso)
  if (session.course_id) {
    const done = await db.study_sessions
      .where('course_id').equals(session.course_id)
      .filter((s) => s.status === 'completed')
      .toArray()
    const totalSec = done.reduce((acc, s) => acc + (s.focus_seconds || 0), 0)
    if (totalSec >= 10 * 3600) await unlock('10h_curso', unlocked)
  }

  return { xpGained, achievements: unlocked }
}

/**
 * Recalcula XP/streak/conquistas a partir do estado local (sessões + notas).
 * Usado após o pull (descida) de outro dispositivo: como gamificação é derivável
 * dos dados-fonte, qualquer aparelho chega ao MESMO resultado, sem depender de um
 * contador incremental que só existia no aparelho onde a sessão foi concluída.
 * Não retorna celebração (silencioso) — só reconcilia o estado.
 */
export async function recomputeGamification() {
  const completed = await db.study_sessions.filter((s) => s.status === 'completed').toArray()
  const notes = await db.notes.toArray()

  // XP = soma de round(focus/60) por sessão (igual à regra incremental).
  const xp_total = completed.reduce((a, s) => a + Math.round((s.focus_seconds || 0) / 60), 0)

  // Streak = dias-calendário consecutivos (até hoje/ontem) com ≥1 sessão concluída.
  const days = [...new Set(completed.filter((s) => s.ended_at).map((s) => localDayKey(new Date(s.ended_at))))].sort().reverse()
  let streak_count = 0
  let streak_last_day = days[0] || null
  if (days.length) {
    const gapToToday = dayDiff(days[0], localDayKey())
    if (gapToToday === 0 || gapToToday === 1) {
      streak_count = 1
      for (let i = 1; i < days.length; i++) {
        if (dayDiff(days[i], days[i - 1]) === 1) streak_count++
        else break
      }
    }
  }

  await db.gamification.put({ id: 1, xp_total, streak_count, streak_last_day, updated_at: nowISO() })

  // Conquistas re-derivadas (idempotente: unlock não duplica).
  const bag = []
  if (completed.length) await unlock('primeira_sessao', bag)
  if (streak_count >= 7) await unlock('streak_7', bag)
  if (streak_count >= 30) await unlock('streak_30', bag)
  const perCourse = {}
  for (const s of completed) perCourse[s.course_id] = (perCourse[s.course_id] || 0) + (s.focus_seconds || 0)
  if (Object.values(perCourse).some((v) => v >= 10 * 3600)) await unlock('10h_curso', bag)
  if (notes.some((n) => n.enriched_text)) await unlock('primeira_nota_enriquecida', bag)
  if (notes.some((n) => n.notion_url)) await unlock('primeira_exportacao_notion', bag)
  return bag
}

/** Desbloqueios pontuais disparados por outras ações (IA, Notion). */
export async function unlockSlug(slug) {
  const bag = []
  await unlock(slug, bag)
  return bag
}

/**
 * Progresso das metas na semana corrente (ESPEC §4.4):
 * minutes_per_week e sessions_per_week sobre study_sessions CONCLUÍDAS na semana.
 */
export async function weeklyGoalProgress() {
  const { from, to } = currentWeekRange()
  const goals = await db.goals.filter((g) => g.active).toArray()
  const courses = await db.courses.toArray()
  const courseById = Object.fromEntries(courses.map((c) => [c.id, c]))

  // sessões concluídas na semana, por curso
  const sessions = await db.study_sessions
    .filter((s) => s.status === 'completed' && s.ended_at && s.ended_at >= from && s.ended_at < to)
    .toArray()

  return goals.map((goal) => {
    const cs = sessions.filter((s) => s.course_id === goal.course_id)
    let progress = 0
    if (goal.kind === 'minutes_per_week') {
      progress = Math.round(cs.reduce((a, s) => a + (s.focus_seconds || 0), 0) / 60)
    } else {
      progress = cs.length // sessions_per_week
    }
    const ratio = goal.target > 0 ? Math.min(1, progress / goal.target) : 0
    return {
      goal_id: goal.id,
      course: courseById[goal.course_id]?.name ?? '—',
      shape: courseById[goal.course_id]?.shape ?? 'dot',
      kind: goal.kind,
      target: goal.target,
      progress,
      ratio,
      met: progress >= goal.target
    }
  })
}
