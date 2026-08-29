/**
 * Subtipos: o que o lugar é DENTRO da categoria.
 *
 * "Restaurante" responde pouco quando há sessenta deles — o que se procura é
 * sushi, italiano, churrascaria. O subtipo é esse segundo nível, e ele é por
 * categoria: "confeitaria" só faz sentido embaixo de café/padaria, e oferecê-lo
 * para um parque seria ruído.
 *
 * DUAS fontes, uma lista só:
 *
 *   1. SUGESTÕES embutidas (`BUILT_IN_SUBTYPES`). Não são linhas no banco — são
 *      o vocabulário inicial, para a primeira pessoa a cadastrar um restaurante
 *      não encarar um campo vazio. Só viram linha quando alguém escolhe uma.
 *   2. CRIADOS À MÃO, que são linhas em `place_subtypes` e sincronizam como
 *      qualquer outra coisa.
 *
 * O id é DETERMINÍSTICO (`categoria--slug`). É o detalhe que evita o problema
 * clássico do offline: criar "Sushi" no celular e "Sushi" no PC antes de
 * sincronizar geraria dois subtipos idênticos com uuids diferentes, e nenhum
 * filtro conseguiria juntá-los depois. Com id derivado do nome, os dois
 * convergem para a MESMA linha no last-write-wins.
 */

/** Sugestões por categoria. Ponto de partida, não catálogo fechado. */
export const BUILT_IN_SUBTYPES = {
  restaurant: [
    'Sushi', 'Italiano', 'Churrascaria', 'Hamburgueria', 'Pizzaria',
    'Árabe', 'Mexicano', 'Japonês', 'Chinês', 'Peruano',
    'Frutos do mar', 'Vegetariano', 'Comida caseira', 'Buffet', 'Pastelaria'
  ],
  cafe: [
    'Cafeteria', 'Doceria', 'Confeitaria', 'Padaria', 'Casa de chá',
    'Brunch', 'Sorveteria', 'Açaí'
  ],
  bar: [
    'Cervejaria', 'Boteco', 'Pub', 'Vinho', 'Drinks', 'Karaokê', 'Balada'
  ],
  park: [
    'Parque urbano', 'Praça', 'Trilha', 'Praia', 'Mirante', 'Jardim botânico'
  ],
  shop: [
    'Livraria', 'Roupas', 'Mercado', 'Feira', 'Shopping', 'Loja de bairro', 'Discos'
  ],
  hotel: [
    'Hotel', 'Pousada', 'Hostel', 'Resort', 'Airbnb'
  ],
  attraction: [
    'Museu', 'Teatro', 'Cinema', 'Show', 'Exposição', 'Ponto turístico', 'Centro cultural'
  ],
  other: []
}

/** Slug estável: sem acento, sem pontuação, minúsculo, hífens no lugar de espaço. */
export function slugify(name) {
  return String(name || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/** Id determinístico do subtipo — ver o comentário do topo. */
export function subtypeId(category, name) {
  const slug = slugify(name)
  return slug ? `${category || 'other'}--${slug}` : ''
}

/**
 * Todos os subtipos oferecidos para uma categoria: as sugestões embutidas mais
 * os criados à mão, sem repetir (um criado com o mesmo nome de uma sugestão
 * ocupa o mesmo id, então ele simplesmente vence).
 */
export function subtypesForCategory(category, custom = []) {
  const out = new Map()
  for (const name of BUILT_IN_SUBTYPES[category] || []) {
    const id = subtypeId(category, name)
    out.set(id, { id, category, name, isCustom: false })
  }
  for (const row of custom) {
    if (row.category !== category) continue
    out.set(row.id, { id: row.id, category: row.category, name: row.name, isCustom: true })
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
}

/**
 * Índice `id → subtipo` de TODAS as categorias.
 * Serve para rotular um lugar cujo subtipo veio de uma categoria que ele não
 * usa mais — sem isso, mudar a categoria do lugar apagaria o rótulo da tela.
 */
export function buildSubtypeMap(custom = []) {
  const map = {}
  for (const [category, names] of Object.entries(BUILT_IN_SUBTYPES)) {
    for (const name of names) {
      const id = subtypeId(category, name)
      map[id] = { id, category, name, isCustom: false }
    }
  }
  for (const row of custom) {
    map[row.id] = { id: row.id, category: row.category, name: row.name, isCustom: true }
  }
  return map
}

/**
 * Rótulo de um subtipo. Se o id não estiver em lugar nenhum (subtipo criado em
 * outro aparelho que ainda não desceu), reconstrói o nome a partir do próprio
 * id em vez de mostrar `restaurant--sushi` na tela.
 */
export function subtypeLabel(map, id) {
  if (!id) return ''
  const hit = map?.[id]
  if (hit) return hit.name
  const slug = String(id).split('--').slice(1).join('--') || String(id)
  return slug.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase())
}

/** Subtipos realmente em uso, com quantos lugares cada um — alimenta os filtros. */
export function subtypesInUse(places, map) {
  const counts = new Map()
  for (const p of places || []) {
    if (!p.subtype) continue
    counts.set(p.subtype, (counts.get(p.subtype) || 0) + 1)
  }
  return [...counts.entries()]
    .map(([id, count]) => ({ id, count, name: subtypeLabel(map, id), category: map?.[id]?.category || null }))
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
}
