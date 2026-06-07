import { localDayKey, isoWeekday } from './time.js'

/**
 * Monta a matriz do heatmap de constância (estilo GitHub) a partir das sessões
 * CONCLUÍDAS, agrupadas por dia-calendário no fuso de São Paulo.
 *
 * Identidade: a intensidade é codificada por NÍVEL (0–4), renderizado como valor/
 * opacidade da tinta (ver CSS .heat-cell), nunca por matiz. Limiares fixos em
 * minutos focados — estáveis e legíveis para uso de estudo.
 *
 * Retorna colunas (semanas, segunda→domingo), rótulos de mês e um resumo textual.
 */
const MES = ['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ']
const DAY_MS = 86400000

/** Nível 0–4 a partir de minutos focados no dia. */
function levelFor(minutes) {
  if (minutes <= 0) return 0
  if (minutes < 30) return 1
  if (minutes < 60) return 2
  if (minutes < 120) return 3
  return 4
}

/** 'YYYY-MM-DD' a partir de um ms ancorado na meia-noite local (UTC-3 → 03:00Z). */
function keyFromMidUTC(ms) {
  const d = new Date(ms)
  const y = d.getUTCFullYear()
  const m = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function buildContributions(sessions, { weeks = 26, now = new Date() } = {}) {
  // Soma de focus_seconds por dia (só sessões concluídas com fim registrado).
  const byDay = new Map()
  for (const s of sessions || []) {
    if (s.status !== 'completed' || !s.ended_at) continue
    const key = localDayKey(new Date(s.ended_at))
    byDay.set(key, (byDay.get(key) || 0) + (s.focus_seconds || 0))
  }

  const todayKey = localDayKey(now)
  const [ty, tm, td] = todayKey.split('-').map(Number)
  const wd = isoWeekday(now) // segunda=0 … domingo=6
  const todayMidUTC = Date.UTC(ty, tm - 1, td, 3) // meia-noite local de hoje, em UTC
  const mondayThisWeek = todayMidUTC - wd * DAY_MS
  const startUTC = mondayThisWeek - (weeks - 1) * 7 * DAY_MS

  const columns = []
  const monthLabels = []
  let activeDays = 0
  let totalMinutes = 0

  for (let w = 0; w < weeks; w++) {
    const col = []
    for (let d = 0; d < 7; d++) {
      const ms = startUTC + (w * 7 + d) * DAY_MS
      const key = keyFromMidUTC(ms)
      const seconds = byDay.get(key) || 0
      const minutes = Math.round(seconds / 60)
      const isFuture = key > todayKey
      const isToday = key === todayKey
      if (!isFuture && seconds > 0) { activeDays++; totalMinutes += minutes }
      col.push({ dayKey: key, minutes, level: isFuture ? 0 : levelFor(minutes), isFuture, isToday })
    }
    columns.push(col)
    // Rótulo de mês: marca quando a segunda-feira da coluna troca de mês.
    const monThKey = col[0].dayKey
    const mon = Number(monThKey.slice(5, 7)) - 1
    const prev = monthLabels.length ? monthLabels[monthLabels.length - 1].mon : -1
    monthLabels.push({ col: w, mon, label: mon !== prev ? MES[mon] : '' })
  }

  return { columns, monthLabels, activeDays, totalMinutes, weeks }
}
