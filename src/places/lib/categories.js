/**
 * Categorias de lugar — porte de `constants/Colors.ts` + `utils/categories.ts`
 * do MyPlaces nativo.
 *
 * A regra de identidade é a MESMA do Atlas (§7): categoria se distingue por
 * FORMA, não por cor. As oito categorias padrão usam os glifos geométricos
 * (`CategoryGlyph`, o mesmo componente dos cursos); só categoria criada à mão
 * carrega cor própria, porque ali a cor é escolha da pessoa e não decoração.
 *
 * A exceção é o MAPA: `CATEGORY_MAP_COLORS` existe porque pin monocromático
 * sobre tile colorido de mapa vira mancha — ali a cor está distinguindo pin de
 * pin sobre um fundo que não controlamos, que é dado, não enfeite.
 */

export const BUILT_IN_CATEGORIES = [
  'restaurant', 'cafe', 'bar', 'park', 'shop', 'hotel', 'attraction', 'other'
]

export const CATEGORY_LABELS = {
  restaurant: 'Restaurante',
  cafe: 'Café',
  bar: 'Bar',
  park: 'Parque',
  shop: 'Loja',
  hotel: 'Hotel',
  attraction: 'Atração',
  other: 'Outro'
}

/** Forma geométrica de cada categoria padrão (espelha o CategoryGlyph do Atlas). */
export const CATEGORY_SHAPES = {
  restaurant: 'square',
  cafe: 'circle',
  bar: 'triangle',
  park: 'leaf',
  hotel: 'diamond',
  shop: 'bag',
  attraction: 'star',
  other: 'dot'
}

/** Ícone (nome semântico) de cada categoria padrão — usado dentro do pin do mapa. */
export const CATEGORY_ICONS = {
  restaurant: 'cutlery',
  cafe: 'coffee',
  bar: 'glass',
  park: 'tree',
  shop: 'bag',
  hotel: 'bed',
  attraction: 'camera',
  other: 'pin'
}

/**
 * Cores dos pins no mapa. Único lugar do app onde categoria vira cor — ver o
 * comentário do topo.
 */
export const CATEGORY_MAP_COLORS = {
  restaurant: '#d94c3d',
  cafe: '#9e6b3d',
  bar: '#a45dc4',
  park: '#3d8b56',
  shop: '#e0a020',
  hotel: '#3a5fbf',
  attraction: '#d97f3d',
  other: '#6b6b70'
}

/** Paleta de ícones oferecida ao criar categoria própria. */
export const ICON_PALETTE = [
  'cutlery', 'coffee', 'glass', 'tree', 'bag', 'bed', 'camera', 'pin',
  'home', 'plane', 'car', 'train', 'bike', 'beer', 'cake', 'book',
  'briefcase', 'building', 'bus', 'film', 'gamepad', 'gift', 'graduation',
  'heart', 'hospital', 'leaf', 'music', 'paw', 'pencil', 'cart',
  'star', 'sun', 'umbrella', 'university', 'wifi', 'ball'
]

/** Paleta de cores de categoria própria (par claro/escuro — contraste nos dois temas). */
export const COLOR_PALETTE = [
  { light: '#5a7d4a', dark: '#7a9d6a' },
  { light: '#3a5fbf', dark: '#6088c4' },
  { light: '#487ba3', dark: '#6a9bc3' },
  { light: '#9e6b3d', dark: '#c08a5c' },
  { light: '#7a3d6b', dark: '#b06a9c' },
  { light: '#3d7a6b', dark: '#5fb09c' },
  { light: '#0d0d0f', dark: '#f5f5f4' },
  { light: '#6b6b70', dark: '#9c9c9f' },
  { light: '#a1a1a6', dark: '#6b6b70' }
]

/**
 * Índice `id → info` juntando as oito padrão com as criadas pela pessoa.
 * Categoria própria com o mesmo id de uma padrão sobrescreve — é o que permite
 * renomear "Outro" sem tocar no código.
 */
export function buildCategoryMap(custom = []) {
  const map = {}
  for (const id of BUILT_IN_CATEGORIES) {
    map[id] = {
      id,
      label: CATEGORY_LABELS[id] || id,
      icon: CATEGORY_ICONS[id] || 'pin',
      shape: CATEGORY_SHAPES[id] || 'dot',
      colorLight: '#0d0d0f',
      colorDark: '#f5f5f4',
      isCustom: false
    }
  }
  for (const c of custom) {
    map[c.id] = {
      id: c.id,
      label: c.name,
      icon: c.icon,
      shape: null,
      colorLight: c.color_light,
      colorDark: c.color_dark,
      isCustom: true
    }
  }
  return map
}

/** Info da categoria com queda para "Outro" — lugar importado pode citar categoria que não existe mais. */
export function categoryInfo(map, id) {
  return map[id] || map.other || {
    id: 'other', label: 'Outro', icon: 'pin', shape: 'dot',
    colorLight: '#6b6b70', colorDark: '#9c9c9f', isCustom: false
  }
}

/** Cor de uma categoria no tema atual (só faz sentido para as personalizadas). */
export function categoryColor(info, isDark) {
  if (!info) return isDark ? '#9c9c9f' : '#6b6b70'
  return isDark ? info.colorDark : info.colorLight
}

/** Cor do pin no mapa: categoria própria usa a cor dela; padrão usa a paleta do mapa. */
export function pinColor(info, isDark) {
  if (!info) return CATEGORY_MAP_COLORS.other
  if (info.isCustom) return categoryColor(info, isDark)
  return CATEGORY_MAP_COLORS[info.id] || CATEGORY_MAP_COLORS.other
}
