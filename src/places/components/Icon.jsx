/**
 * Ícones lineares de Lugares.
 *
 * O app nativo usava FontAwesome (uma fonte inteira, ~170 KB, por causa de umas
 * trinta formas). Aqui é SVG traçado no mesmo peso da `NavIcon` do Atlas, o que
 * mantém a coerência com o resto da casa e não adiciona nenhum kilobyte de
 * fonte ao bundle.
 *
 * Os nomes são os mesmos do `ICON_PALETTE` — categoria criada antes da migração
 * continua encontrando o seu ícone.
 */

const P = {
  // --- ações e navegação
  search: <><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></>,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  plus: <path d="M12 5v14M5 12h14" />,
  check: <path d="M4.5 12.5l5 5 10-11" />,
  chevron: <path d="M9 5l7 7-7 7" />,
  back: <path d="M15 5l-7 7 7 7" />,
  pencil: <><path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19l-4 1z" /></>,
  trash: <><path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13" /><path d="M10 11v6M14 11v6" /></>,
  copy: <><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" /></>,
  share: <><circle cx="18" cy="5.5" r="2.5" /><circle cx="6" cy="12" r="2.5" /><circle cx="18" cy="18.5" r="2.5" /><path d="M8.2 10.8l7.6-4M8.2 13.2l7.6 4" /></>,
  // Etiqueta — os SUBTIPOS de uma categoria (sushi dentro de restaurante).
  tag: <><path d="M3 3.5h7.2L21 14.3a2 2 0 0 1 0 2.8l-3.9 3.9a2 2 0 0 1-2.8 0L3.5 10.2z" /><circle cx="7.6" cy="7.6" r="1.3" /></>,
  filter: <path d="M4 6h16M7 12h10M10 18h4" />,
  sliders: <><path d="M4 8h10M18 8h2M4 16h4M12 16h8" /><circle cx="16" cy="8" r="2" /><circle cx="10" cy="16" r="2" /></>,
  list: <><path d="M8 7h12M8 12h12M8 17h12" /><circle cx="4.5" cy="7" r="1" /><circle cx="4.5" cy="12" r="1" /><circle cx="4.5" cy="17" r="1" /></>,
  grid: <><rect x="4" y="4" width="7" height="7" rx="1.5" /><rect x="13" y="4" width="7" height="7" rx="1.5" /><rect x="4" y="13" width="7" height="7" rx="1.5" /><rect x="13" y="13" width="7" height="7" rx="1.5" /></>,
  rows: <><rect x="4" y="5" width="16" height="5" rx="1.5" /><rect x="4" y="14" width="16" height="5" rx="1.5" /></>,
  compress: <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />,
  info: <><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5.5M12 7.8v.4" /></>,
  crosshair: <><circle cx="12" cy="12" r="6.5" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3" /></>,
  shuffle: <><path d="M4 6h4l8 12h4M4 18h4l2-3M16 6h4M18 4l2 2-2 2M18 16l2 2-2 2" /></>,
  download: <><path d="M12 4v11M7.5 11l4.5 4.5 4.5-4.5" /><path d="M4 19h16" /></>,
  upload: <><path d="M12 19V8M7.5 12L12 7.5 16.5 12" /><path d="M4 20h16" /></>,
  refresh: <><path d="M20 12a8 8 0 1 1-2.6-5.9" /><path d="M20 4v4h-4" /></>,
  warn: <><path d="M12 4l9 16H3z" /><path d="M12 10v4.5M12 17.2v.3" /></>,
  ban: <><circle cx="12" cy="12" r="8.5" /><path d="M6 18L18 6" /></>,
  road: <><path d="M8 4L6 20M16 4l2 16M12 5v3M12 11v3M12 17v3" /></>,
  route: <><circle cx="6" cy="6" r="2.5" /><circle cx="18" cy="18" r="2.5" /><path d="M6 8.5v5a4 4 0 0 0 4 4h5.5" /></>,
  target: <><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="3.5" /></>,

  // --- conteúdo
  heart: <path d="M12 20s-7-4.4-7-9.2A4 4 0 0 1 12 8a4 4 0 0 1 7 2.8C19 15.6 12 20 12 20z" />,
  star: <path d="M12 3.5l2.6 5.8 6.4.7-4.8 4.2 1.4 6.3-5.6-3.3-5.6 3.3 1.4-6.3L3 10l6.4-.7z" />,
  image: <><rect x="3.5" y="5" width="17" height="14" rx="2" /><circle cx="8.5" cy="10" r="1.6" /><path d="M4 17l5-5 4 4 2.5-2.5L20 17" /></>,
  camera: <><path d="M4 8h3l1.5-2h7L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z" /><circle cx="12" cy="13" r="3.5" /></>,
  pin: <><path d="M12 21s7-6.3 7-11a7 7 0 1 0-14 0c0 4.7 7 11 7 11z" /><circle cx="12" cy="10" r="2.6" /></>,
  map: <><path d="M9 4L3.5 6.4v13L9 17l6 2.6 5.5-2.4v-13L15 6.4z" /><path d="M9 4v13M15 6.4v13.2" /></>,
  calendar: <><rect x="3.5" y="5" width="17" height="15" rx="2" /><path d="M3.5 9.5h17M8 3v4M16 3v4" /></>,
  chart: <><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></>,
  trophy: <><path d="M7 4h10v4a5 5 0 0 1-10 0z" /><path d="M7 5H4v1.5A3.5 3.5 0 0 0 7.5 10M17 5h3v1.5A3.5 3.5 0 0 1 16.5 10" /><path d="M12 13v4M9 20h6M10 17h4" /></>,
  flag: <><path d="M6 3v18" /><path d="M6 4.5h12l-2.5 4L18 12.5H6z" /></>,
  compass: <><circle cx="12" cy="12" r="8.5" /><path d="M15 9l-2 4.2L9 15l2-4.2z" /></>,
  globe: <><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.2 2.4 3.3 5.3 3.3 8.5s-1.1 6.1-3.3 8.5c-2.2-2.4-3.3-5.3-3.3-8.5S9.8 5.9 12 3.5z" /></>,
  fire: <><path d="M12 21c3.3 0 6-2.4 6-5.4 0-3.6-3.4-5.2-3.4-8.6-1.6.7-2.6 2.2-2.6 4-1-.6-1.6-1.7-1.6-3C8.4 9.4 6 11.6 6 15.6 6 18.6 8.7 21 12 21z" /></>,
  rocket: <><path d="M12 3c3.5 2.2 5.5 5.7 5.5 9.5L14 16h-4l-3.5-3.5C6.5 8.7 8.5 5.2 12 3z" /><circle cx="12" cy="10" r="1.8" /><path d="M9 17l-2 4 4-2M15 17l2 4-4-2" /></>,
  lock: <><rect x="5" y="10.5" width="14" height="9.5" rx="2" /><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" /></>,

  // --- companhia
  user: <><circle cx="12" cy="8" r="3.5" /><path d="M5 20a7 7 0 0 1 14 0" /></>,
  users: <><circle cx="9" cy="8" r="3.2" /><path d="M3 20a6 6 0 0 1 12 0" /><path d="M16 5.4a3.2 3.2 0 0 1 0 5.2M17 14.5a6 6 0 0 1 4 5.5" /></>,
  home: <><path d="M4 11l8-6.5 8 6.5" /><path d="M6 10v10h12V10" /><path d="M10 20v-5h4v5" /></>,

  // --- paleta de ícones das categorias personalizadas
  cutlery: <><path d="M6 3v7a2 2 0 0 0 4 0V3M8 12v9" /><path d="M17 3c-1.5 1.5-2 3-2 5s.6 3 2 3.5V21" /></>,
  coffee: <><path d="M4 8h12v6a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4z" /><path d="M16 9.5h2a2.5 2.5 0 0 1 0 5h-2" /><path d="M7 3v2M11 3v2" /></>,
  glass: <><path d="M5 4h14l-6 8v6M13 18h4M9 18h4" /></>,
  tree: <><path d="M12 3l5 7h-3l4 6H6l4-6H7z" /><path d="M12 16v5" /></>,
  bag: <><path d="M5 8h14l-1 12H6z" /><path d="M9 8V6a3 3 0 0 1 6 0v2" /></>,
  bed: <><path d="M3 19V7M3 12h18v7M3 19h18" /><circle cx="7.5" cy="10" r="2" /><path d="M11 12V9h7a3 3 0 0 1 3 3" /></>,
  plane: <path d="M10.5 20l1.5-6L4 10.5V9l8 1.5L14 4h2l-1 6.8 6 1.4V14l-6-1 1 7h-2z" />,
  car: <><path d="M4 16v-3l2-5h12l2 5v3" /><path d="M3 16h18v3H3z" /><circle cx="7.5" cy="19" r="1.4" /><circle cx="16.5" cy="19" r="1.4" /></>,
  train: <><rect x="6" y="4" width="12" height="13" rx="3" /><path d="M6 11h12M8.5 21l2-4M15.5 21l-2-4" /><circle cx="9.5" cy="14" r="1" /><circle cx="14.5" cy="14" r="1" /></>,
  bike: <><circle cx="6" cy="17" r="3.5" /><circle cx="18" cy="17" r="3.5" /><path d="M6 17l4-8h5l3 8M9 9h4" /></>,
  beer: <><path d="M5 6h10v14H5z" /><path d="M15 9h3a2 2 0 0 1 0 5h-3" /><path d="M5 9h10" /></>,
  cake: <><path d="M4 20v-6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v6z" /><path d="M4 16c2 1.5 4 1.5 6 0s4-1.5 6 0 2 1.5 4 0" /><path d="M12 9V6" /></>,
  book: <><path d="M4 5h7a2 2 0 0 1 2 2v13a2 2 0 0 0-2-2H4z" /><path d="M20 5h-7a2 2 0 0 0-2 2v13a2 2 0 0 1 2-2h7z" /></>,
  briefcase: <><rect x="3" y="7.5" width="18" height="12" rx="2" /><path d="M9 7.5V6a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v1.5M3 13h18" /></>,
  building: <><rect x="5" y="3.5" width="14" height="17" rx="1.5" /><path d="M9 7h2M13 7h2M9 11h2M13 11h2M10.5 20.5V16h3v4.5" /></>,
  bus: <><rect x="4" y="4" width="16" height="13" rx="2" /><path d="M4 11h16M7 21v-3M17 21v-3" /><circle cx="8" cy="14" r="1" /><circle cx="16" cy="14" r="1" /></>,
  film: <><rect x="3.5" y="5" width="17" height="14" rx="2" /><path d="M8 5v14M16 5v14M3.5 12h17" /></>,
  gamepad: <><path d="M8 8h8a5 5 0 0 1 0 10c-1.8 0-2.4-1.2-4-1.2S9.8 18 8 18a5 5 0 0 1 0-10z" /><path d="M8.5 11v3M7 12.5h3" /><circle cx="16" cy="12.5" r="1" /></>,
  gift: <><rect x="3.5" y="9" width="17" height="4" /><path d="M5 13v7h14v-7M12 9v11" /><path d="M12 9S10.5 4 8 4a2 2 0 0 0 0 5M12 9s1.5-5 4-5a2 2 0 0 1 0 5" /></>,
  graduation: <><path d="M12 4l9 4.5-9 4.5-9-4.5z" /><path d="M6.5 10.5V16c0 1.4 2.5 2.5 5.5 2.5s5.5-1.1 5.5-2.5v-5.5" /></>,
  hospital: <><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M12 8.5v7M8.5 12h7" /></>,
  leaf: <path d="M5 19c0-9 5-14 14-14 0 9-5 14-14 14zM9 15l6-6" />,
  music: <><path d="M9 18V6l10-2v12" /><circle cx="6.5" cy="18" r="2.5" /><circle cx="16.5" cy="16" r="2.5" /></>,
  paw: <><circle cx="8" cy="8" r="1.8" /><circle cx="12" cy="6.5" r="1.8" /><circle cx="16" cy="8" r="1.8" /><path d="M12 11c3 0 5 2 5 4.5S15 20 12 20s-5-2-5-4.5S9 11 12 11z" /></>,
  cart: <><circle cx="9" cy="19" r="1.6" /><circle cx="17" cy="19" r="1.6" /><path d="M3 4h2l2.5 11h11L21 7H6" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6L17 7M7 17l-1.4 1.4" /></>,
  umbrella: <><path d="M3 12a9 9 0 0 1 18 0z" /><path d="M12 12v6a2.5 2.5 0 0 0 5 0" /></>,
  university: <><path d="M3 10l9-5 9 5" /><path d="M5 10v9M9.5 10v9M14.5 10v9M19 10v9M3 20h18" /></>,
  wifi: <><path d="M4 9a13 13 0 0 1 16 0M7 12.5a8.5 8.5 0 0 1 10 0M10 16a4 4 0 0 1 4 0" /><circle cx="12" cy="19" r="1" /></>,
  ball: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5l3.5 2.5-1.3 4h-4.4L8.5 10z" /><path d="M12 3.5v4M4 10l4.5.5M20 10l-4.5.5M7 19.5l2.8-3.5M17 19.5L14.2 16" /></>
}

export default function Icon({ name, size = 18, strokeWidth = 1.7, fill = false, style, className }) {
  const path = P[name] || P.pin
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={fill ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      style={{ flexShrink: 0, display: 'block', ...style }}
    >
      {path}
    </svg>
  )
}

export const ICON_NAMES = Object.keys(P)
