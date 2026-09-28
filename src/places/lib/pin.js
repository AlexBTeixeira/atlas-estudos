import { CATEGORY_ICONS } from './categories.js'

/**
 * O pino do mapa, desenhado à mão em SVG com o ícone da categoria dentro —
 * o mesmo desenho do app nativo.
 *
 * Vive num módulo próprio (e não dentro da tela do mapa) porque agora há TRÊS
 * mapas: o mapa geral, o minimapa da ficha do lugar e o seletor de coordenada
 * do cadastro. Três cópias do mesmo pino seria a garantia de que um deles
 * ficaria para trás na próxima mudança de forma.
 *
 * Vai como string de HTML porque o `divIcon` do Leaflet não aceita componente
 * React.
 */
export function pinHtml(color, info, selected) {
  const iconName = info?.isCustom ? info.icon : CATEGORY_ICONS[info?.id]
  return `
    <span class="place-pin ${selected ? 'is-selected' : ''}" style="--pin:${color}">
      <svg width="34" height="42" viewBox="0 0 34 42" aria-hidden="true">
        <path d="M17 41C17 41 32 25.5 32 16A15 15 0 1 0 2 16c0 9.5 15 25 15 25z"
              fill="var(--pin)" stroke="rgba(0,0,0,0.22)" stroke-width="1"/>
        <circle cx="17" cy="15.5" r="7.5" fill="rgba(255,255,255,0.92)"/>
      </svg>
      <span class="place-pin-glyph" style="color:${color}">${MINI_ICONS[iconName] || MINI_ICONS.pin}</span>
    </span>`
}

/**
 * Versão reduzida dos ícones para dentro do pin (10px). Os traços do `Icon.jsx`
 * viram manchas nesse tamanho, então aqui cada forma é simplificada.
 */
export const MINI_ICONS = {
  cutlery: '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4 2v4a1.5 1.5 0 0 0 3 0V2M5.5 8v6M11.5 2c-1 1-1.4 2-1.4 3.4S10.6 7.6 11.5 8v6"/></svg>',
  coffee: '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M3 5h8v4.5A3.5 3.5 0 0 1 7.5 13h-1A3.5 3.5 0 0 1 3 9.5z"/><path d="M11 6h1.5a1.75 1.75 0 0 1 0 3.5H11"/></svg>',
  glass: '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3h10l-5 6v4M5.5 13h5"/></svg>',
  tree: '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M8 2l3.5 5H9l2.5 4h-7L7 7H4.5z"/><path d="M8 11v3"/></svg>',
  bag: '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M3.5 5.5h9l-.8 8h-7.4z"/><path d="M6 5.5V4a2 2 0 0 1 4 0v1.5"/></svg>',
  bed: '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M2 13V4M2 8h12v5M2 13h12"/><circle cx="5" cy="6.5" r="1.3"/></svg>',
  camera: '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="2" y="4.5" width="12" height="8.5" rx="1.5"/><circle cx="8" cy="8.7" r="2.4"/><path d="M6 4.5l1-1.5h2l1 1.5"/></svg>',
  pin: '<svg viewBox="0 0 16 16" width="10" height="10" fill="currentColor"><circle cx="8" cy="8" r="3"/></svg>',
  star: '<svg viewBox="0 0 16 16" width="11" height="11" fill="currentColor"><path d="M8 2l1.8 3.9 4.2.5-3.1 2.9.9 4.2L8 11.4 4.2 13.5l.9-4.2L2 6.4l4.2-.5z"/></svg>',
  heart: '<svg viewBox="0 0 16 16" width="11" height="11" fill="currentColor"><path d="M8 14s-6-3.6-6-7.4A3.3 3.3 0 0 1 8 4.8a3.3 3.3 0 0 1 6 1.8C14 10.4 8 14 8 14z"/></svg>',
  home: '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M2.5 7.5L8 3l5.5 4.5"/><path d="M4 7v6h8V7"/></svg>'
}

/** Tiles do OpenStreetMap — a mesma camada nos três mapas. */
export const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
export const TILE_ATTR = '&copy; OpenStreetMap'

/**
 * Link para o Google Maps a partir da coordenada.
 *
 * Sempre pela COORDENADA, nunca pelo nome: "Hashi" abre uma lista de resultados
 * e o pino que interessa é o que você marcou, não o que o Google acha parecido.
 */
export const googleMapsUrl = (lat, lng) =>
  `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`

/** Rota até a coordenada, a partir de onde a pessoa estiver. */
export const googleDirectionsUrl = (lat, lng) =>
  `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`
