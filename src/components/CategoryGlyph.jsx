import { useId } from 'react'

/**
 * Categorias por FORMA, não por cor (ESPEC §7.5). Glyphs geométricos com stroke
 * na cor do texto. Quando `active`, o glyph ganha o degradê de marca.
 * Formas: square | circle | triangle | leaf | diamond | bag | star | dot
 */
export const SHAPES = ['square', 'circle', 'triangle', 'leaf', 'diamond', 'bag', 'star', 'dot']

export default function CategoryGlyph({ shape = 'dot', size = 22, active = false, strokeWidth = 1.6 }) {
  const gid = useId()
  const stroke = active ? `url(#${gid})` : 'currentColor'
  const fillStar = active ? `url(#${gid})` : 'none'

  const paths = {
    square: <rect x="4" y="4" width="16" height="16" rx="3" fill="none" stroke={stroke} strokeWidth={strokeWidth} />,
    circle: <circle cx="12" cy="12" r="8" fill="none" stroke={stroke} strokeWidth={strokeWidth} />,
    triangle: <path d="M12 4 L20 19 L4 19 Z" fill="none" stroke={stroke} strokeWidth={strokeWidth} strokeLinejoin="round" />,
    leaf: <path d="M5 19 C5 10 10 5 19 5 C19 14 14 19 5 19 Z M9 15 L15 9" fill="none" stroke={stroke} strokeWidth={strokeWidth} strokeLinejoin="round" strokeLinecap="round" />,
    diamond: <path d="M12 3 L21 12 L12 21 L3 12 Z" fill="none" stroke={stroke} strokeWidth={strokeWidth} strokeLinejoin="round" />,
    bag: <path d="M6 8 H18 L17 20 H7 Z M9 8 V6.5 A3 3 0 0 1 15 6.5 V8" fill="none" stroke={stroke} strokeWidth={strokeWidth} strokeLinejoin="round" strokeLinecap="round" />,
    star: <path d="M12 3.5 L14.6 9.3 L21 10 L16.2 14.2 L17.6 20.5 L12 17.2 L6.4 20.5 L7.8 14.2 L3 10 L9.4 9.3 Z" fill={fillStar} stroke={stroke} strokeWidth={strokeWidth} strokeLinejoin="round" />,
    dot: <circle cx="12" cy="12" r="4.5" fill={active ? `url(#${gid})` : 'currentColor'} stroke="none" />
  }

  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="var(--brand-start)" />
          <stop offset="100%" stopColor="var(--brand-end)" />
        </linearGradient>
      </defs>
      {paths[shape] || paths.dot}
    </svg>
  )
}
