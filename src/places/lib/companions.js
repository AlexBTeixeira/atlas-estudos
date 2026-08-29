/**
 * Com quem se foi.
 *
 * Era UM valor por visita (`companion`), e isso obrigava a mentir na metade das
 * idas: jantar com a namorada e a família junto virava "família" ou "namorada",
 * nunca as duas. Agora a visita guarda uma LISTA (`companions`).
 *
 * A coluna singular continua existindo e sendo gravada com o primeiro da lista.
 * Não é redundância: é o que faz os registros antigos continuarem legíveis sem
 * backfill e um aparelho ainda com a versão anterior instalada não quebrar ao
 * ler uma visita gravada aqui.
 *
 * `alone` (sozinho) é EXCLUSIVO por definição — marcar "sozinho + amigos" não
 * descreve nada. `toggleCompanion` cuida disso.
 */

export const COMPANIONS = [
  { v: 'alone', label: 'Sozinho', icon: 'user' },
  { v: 'partner', label: 'Namorada', icon: 'heart' },
  { v: 'family', label: 'Família', icon: 'home' },
  { v: 'friends', label: 'Amigos', icon: 'users' },
  { v: 'work', label: 'Trabalho', icon: 'briefcase' }
]

const BY_ID = new Map(COMPANIONS.map((c) => [c.v, c]))
const ORDER = COMPANIONS.map((c) => c.v)

export const companionLabel = (id) => BY_ID.get(id)?.label || id
export const companionIcon = (id) => BY_ID.get(id)?.icon || 'user'

/**
 * Lista de acompanhantes de uma visita, venha ela de onde vier.
 *
 * Aceita as três formas que existem no banco hoje: a coluna nova já parseada
 * (array), a coluna nova crua (string JSON, como o D1 devolve) e o registro
 * antigo que só tem `companion` no singular.
 */
export function visitCompanions(visit) {
  if (!visit) return []
  const raw = visit.companions
  let list = []
  if (Array.isArray(raw)) list = raw
  else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) list = parsed
    } catch { list = [] }
  }
  // Sem lista, cai no registro antigo. É este ramo que faz todo o histórico já
  // gravado aparecer nos filtros novos sem nenhuma migração de dados.
  if (!list.length && visit.companion) list = [visit.companion]
  return normalizeCompanions(list)
}

/** Sem duplicata, sem valor desconhecido, sempre na ordem em que a UI desenha. */
export function normalizeCompanions(list) {
  const seen = new Set()
  for (const c of list || []) {
    const id = String(c || '').trim()
    if (id && BY_ID.has(id)) seen.add(id)
  }
  return ORDER.filter((id) => seen.has(id))
}

/** Marca/desmarca um acompanhante. "Sozinho" zera o resto e vice-versa. */
export function toggleCompanion(list, id) {
  const current = normalizeCompanions(list)
  const has = current.includes(id)
  if (has) return current.filter((c) => c !== id)
  if (id === 'alone') return ['alone']
  return normalizeCompanions([...current.filter((c) => c !== 'alone'), id])
}

/** "Namorada e família" — para o cartão da visita e o resumo da ficha. */
export function companionsSummary(list) {
  const ids = normalizeCompanions(list)
  if (!ids.length) return ''
  const labels = ids.map(companionLabel)
  if (labels.length === 1) return labels[0]
  return `${labels.slice(0, -1).join(', ')} e ${labels[labels.length - 1]}`
}

/**
 * O lugar foi visitado com X alguma vez?
 * O filtro é do LUGAR, mas o dado é da VISITA — é o que responde "restaurantes
 * onde já fui com a namorada" sem precisar etiquetar lugar nenhum à mão.
 */
export function placeVisitedWith(place, companionId) {
  if (!companionId) return true
  return (place?.visits || []).some((v) => visitCompanions(v).includes(companionId))
}

/** Quantas visitas de cada acompanhante — alimenta o contador dos filtros. */
export function companionCounts(places) {
  const counts = new Map()
  for (const p of places || []) {
    for (const v of p.visits || []) {
      for (const c of visitCompanions(v)) counts.set(c, (counts.get(c) || 0) + 1)
    }
  }
  return counts
}
