/**
 * Tempo e semana — fuso fixo America/Sao_Paulo (autor em Porto Alegre, ESPEC §4.4).
 * Semana ISO: segunda → domingo.
 */
export const TZ = 'America/Sao_Paulo'

/** 'YYYY-MM-DD' do instante `date` no fuso de São Paulo. */
export function localDayKey(date = new Date()) {
  // en-CA produz YYYY-MM-DD
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(date)
}

/** Componentes Y/M/D (no fuso) a partir de uma data. */
function parts(date) {
  const [y, m, d] = localDayKey(date).split('-').map(Number)
  return { y, m, d }
}

/** Índice do dia da semana com segunda=0 ... domingo=6 (no fuso de SP). */
export function isoWeekday(date = new Date()) {
  const wd = new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short' }).format(date)
  const map = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 }
  return map[wd] ?? 0
}

/**
 * Intervalo [from, to) em ISO (UTC) da semana corrente (segunda 00:00 → próxima segunda),
 * ancorado no fuso de SP. Aproximação: SP é UTC-3 sem DST desde 2019, então o início
 * do dia local = 03:00Z. Suficiente para metas semanais pessoais.
 */
export function currentWeekRange(now = new Date()) {
  const wd = isoWeekday(now)
  const { y, m, d } = parts(now)
  // meia-noite local de hoje, em UTC (UTC-3): 03:00Z
  const todayLocalMidnightUTC = Date.UTC(y, m - 1, d, 3, 0, 0)
  const monday = todayLocalMidnightUTC - wd * 86400000
  const nextMonday = monday + 7 * 86400000
  return { from: new Date(monday).toISOString(), to: new Date(nextMonday).toISOString() }
}

/** Diferença em dias de calendário (no fuso) entre duas 'YYYY-MM-DD'. */
export function dayDiff(aKey, bKey) {
  const [ay, am, ad] = aKey.split('-').map(Number)
  const [by, bm, bd] = bKey.split('-').map(Number)
  const a = Date.UTC(ay, am - 1, ad)
  const b = Date.UTC(by, bm - 1, bd)
  return Math.round((b - a) / 86400000)
}

/** mm:ss ou h:mm:ss a partir de segundos. */
export function formatDuration(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  const pad = (n) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`
}

/** Data curta para meta/mono (ex.: 05 JUN). */
export function formatDayMeta(iso) {
  const d = new Date(iso)
  return new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, day: '2-digit', month: 'short' })
    .format(d)
    .replace('.', '')
    .toUpperCase()
}

/** Distância temporal relativa curta ("há 3 h", "há 2 d"). */
export function relativeFromNow(iso) {
  const diff = Date.now() - new Date(iso).getTime()
  const min = Math.floor(diff / 60000)
  if (min < 1) return 'AGORA'
  if (min < 60) return `HÁ ${min} MIN`
  const h = Math.floor(min / 60)
  if (h < 24) return `HÁ ${h} H`
  const d = Math.floor(h / 24)
  if (d < 7) return `HÁ ${d} D`
  return formatDayMeta(iso)
}

/** 'YYYY-MM-DD' + n dias (calendário local). Base do agendamento da revisão. */
export function addDays(dayKey, n) {
  const [y, m, d] = dayKey.split('-').map(Number)
  const t = Date.UTC(y, m - 1, d) + Math.round(n) * 86400000
  const dt = new Date(t)
  const pad = (x) => String(x).padStart(2, '0')
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`
}
