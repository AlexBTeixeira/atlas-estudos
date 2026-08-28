/**
 * Conquistas do MyPlaces — porte de `utils/achievements.ts`.
 *
 * Trabalha sobre lugares HIDRATADOS (o lugar com `visits` e `photos` já
 * anexados — ver `hydratePlaces` em `places-repo.js`), para as regras ficarem
 * idênticas às do app nativo, onde visita e foto moravam dentro do lugar.
 *
 * Ficam separadas das conquistas de estudo (`src/lib/gamification.js`) de
 * propósito: são dois hábitos diferentes e um placar só faria um esconder o
 * outro. Por isso também a tabela é `place_achievements`, não `achievements`.
 */

const totalVisits = (places) => places.reduce((s, p) => s + p.visits.length, 0)

const totalPhotos = (places) => places.reduce((s, p) => s + p.photos.length, 0)

const maxVisitsAtOnePlace = (places) => places.reduce((m, p) => Math.max(m, p.visits.length), 0)

const uniqueCategories = (places) => new Set(places.map((p) => p.category)).size

/** Cidade = último trecho do endereço. Heurística, mas é o que o app sempre usou. */
function uniqueCities(places) {
  const cities = new Set()
  for (const p of places) {
    if (!p.address) continue
    const parts = p.address.split(',').map((s) => s.trim())
    const last = parts[parts.length - 1]
    if (last) cities.add(last.toLowerCase())
  }
  return cities.size
}

function consecutiveVisitDays(places) {
  const days = new Set()
  for (const p of places) {
    for (const v of p.visits) {
      const d = new Date(v.date)
      if (!isNaN(d.getTime())) days.add(d.toISOString().split('T')[0])
    }
  }
  const sorted = [...days].sort()
  let best = 0, current = 0, prev = null
  for (const day of sorted) {
    const d = new Date(day)
    if (prev && Math.round((d.getTime() - prev.getTime()) / 86400000) === 1) current++
    else current = 1
    if (current > best) best = current
    prev = d
  }
  return best
}

const topRatedFrequent = (places) =>
  places.filter((p) => p.visits.length >= 5 && p.visits.every((v) => v.rating === 5)).length

export const PLACE_ACHIEVEMENTS = [
  { id: 'first_step', title: 'Primeiro passo', description: 'Cadastre seu primeiro lugar', glyph: 'flag', check: (p) => p.length >= 1 },
  { id: 'explorer', title: 'Explorador', description: 'Cadastre 10 lugares', glyph: 'compass', check: (p) => p.length >= 10 },
  { id: 'collector', title: 'Colecionador', description: 'Cadastre 50 lugares', glyph: 'trophy', check: (p) => p.length >= 50 },
  { id: 'photographer', title: 'Fotógrafo', description: 'Tire 100 fotos', glyph: 'camera', check: (p) => totalPhotos(p) >= 100 },
  { id: 'regular', title: 'Frequentador', description: 'Visite o mesmo lugar 10 vezes', glyph: 'heart', check: (p) => maxVisitsAtOnePlace(p) >= 10 },
  { id: 'critic', title: 'Crítico', description: 'Avalie 20 lugares diferentes', glyph: 'star', check: (p) => p.filter((x) => x.rating > 0).length >= 20 },
  { id: 'diverse', title: 'Diversificado', description: 'Tenha lugares nas 8 categorias padrão', glyph: 'grid', check: (p) => uniqueCategories(p) >= 8 },
  { id: 'favorite_spot', title: 'Favorito da casa', description: 'Visite um lugar 5 vezes com nota 5', glyph: 'fire', check: (p) => topRatedFrequent(p) >= 1 },
  { id: 'globetrotter', title: 'Globetrotter', description: 'Tenha lugares em 3+ cidades diferentes', glyph: 'globe', check: (p) => uniqueCities(p) >= 3 },
  { id: 'marathoner', title: 'Maratonista', description: 'Registre visitas em 7 dias consecutivos', glyph: 'calendar', check: (p) => consecutiveVisitDays(p) >= 7 },
  { id: 'first_visit', title: 'Primeira impressão', description: 'Registre sua primeira visita', glyph: 'check', check: (p) => totalVisits(p) >= 1 },
  { id: 'centurion', title: 'Centenário', description: 'Registre 100 visitas', glyph: 'rocket', check: (p) => totalVisits(p) >= 100 }
]

/** Ids das conquistas que os dados já satisfazem (independente do que está gravado). */
export function earnedAchievements(hydratedPlaces) {
  return PLACE_ACHIEVEMENTS.filter((a) => {
    try { return a.check(hydratedPlaces) } catch { return false }
  }).map((a) => a.id)
}
