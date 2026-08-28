/**
 * Números do painel de Lugares — porte das funções de cálculo de
 * `app/dashboard.tsx` do MyPlaces.
 *
 * Tudo opera sobre lugares HIDRATADOS (com `visits`/`photos` anexados). São
 * funções puras: a tela só desenha.
 */

const MONTH_NAMES = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez']

export function computeStats(places) {
  const totalVisits = places.reduce((s, p) => s + p.visits.length, 0)
  const totalPhotos = places.reduce((s, p) => s + p.photos.length, 0)
  const rated = places.filter((p) => p.rating > 0)
  const avgRating = rated.length ? rated.reduce((s, p) => s + p.rating, 0) / rated.length : 0
  return {
    totalPlaces: places.filter((p) => p.status === 'visited').length,
    totalVisits,
    totalPhotos,
    avgRating,
    favorites: places.filter((p) => p.is_favorite).length,
    wishlist: places.filter((p) => p.status === 'wishlist').length
  }
}

/** 365 dias, um por posição, do mais antigo ao de hoje (mesma leitura do heatmap do Atlas). */
export function buildHeatmap(places) {
  const counts = new Map()
  for (const p of places) {
    for (const v of p.visits) {
      const d = new Date(v.date)
      if (isNaN(d.getTime())) continue
      const key = d.toISOString().split('T')[0]
      counts.set(key, (counts.get(key) || 0) + 1)
    }
  }
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const days = []
  for (let i = 364; i >= 0; i--) {
    const d = new Date(today.getTime() - i * 86400000)
    const key = d.toISOString().split('T')[0]
    days.push({ date: key, count: counts.get(key) || 0 })
  }
  return days
}

/** Visitas por mês nos últimos 12 meses (a barra do "Ritmo"). */
export function buildMonthlyVisits(places) {
  const counts = {}
  for (const p of places) {
    for (const v of p.visits) {
      const d = new Date(v.date)
      if (isNaN(d.getTime())) continue
      counts[`${d.getFullYear()}-${d.getMonth()}`] = (counts[`${d.getFullYear()}-${d.getMonth()}`] || 0) + 1
    }
  }
  const now = new Date()
  const months = []
  for (let i = 11; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
    months.push({
      key: `${d.getFullYear()}-${d.getMonth()}`,
      label: MONTH_NAMES[d.getMonth()],
      count: counts[`${d.getFullYear()}-${d.getMonth()}`] || 0
    })
  }
  return months
}

/**
 * Quanto de cada categoria — medido em VISITAS, não em lugares cadastrados.
 * A pergunta é "onde você foi", e um bar visitado quinze vezes diz mais sobre
 * isso do que quinze restaurantes cadastrados e nunca visitados.
 */
export function buildCategoryBreakdown(places, catMap) {
  const counts = {}
  for (const p of places) {
    if (p.visits.length > 0) counts[p.category] = (counts[p.category] || 0) + p.visits.length
  }
  const max = Math.max(...Object.values(counts), 1)
  return Object.entries(counts)
    .map(([id, count]) => {
      const info = catMap[id] || catMap.other
      return {
        id,
        label: info?.label || id,
        icon: info?.icon,
        shape: info?.shape,
        isCustom: !!info?.isCustom,
        count,
        percent: (count / max) * 100
      }
    })
    .sort((a, b) => b.count - a.count)
}

/** O lugar mais visitado NO MÊS CORRENTE; empate desempata pela nota. */
export function pickPlaceOfMonth(places) {
  const now = new Date()
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime()
  let best = null
  for (const p of places) {
    const visitsThisMonth = p.visits.filter((v) => {
      const t = new Date(v.date).getTime()
      return !isNaN(t) && t >= monthStart
    }).length
    if (!visitsThisMonth) continue
    if (!best || visitsThisMonth > best.visitsThisMonth ||
        (visitsThisMonth === best.visitsThisMonth && p.rating > best.place.rating)) {
      best = { place: p, visitsThisMonth }
    }
  }
  return best
}

/** Os cinco mais visitados de todos os tempos ("Os de sempre"). */
export function topVisited(places, limit = 5) {
  return places.filter((p) => p.visits.length > 0)
    .sort((a, b) => b.visits.length - a.visits.length)
    .slice(0, limit)
}
