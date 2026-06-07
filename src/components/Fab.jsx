import { PressableScale } from './primitives.jsx'

/** FAB — ação primária. Único botão com degradê + glow (ESPEC §7.1 ponto 4). */
export default function Fab({ onClick, label = 'Ação', icon = '+' }) {
  return (
    <PressableScale
      onClick={onClick}
      aria-label={label}
      className="fab"
      style={{
        position: 'absolute',
        width: 56, height: 56, borderRadius: 'var(--radius-pill)',
        border: 'none',
        background: 'var(--brand-gradient)',
        boxShadow: 'var(--shadow-fab)',
        color: '#fff', fontSize: 26, fontWeight: 300, lineHeight: 1,
        display: 'grid', placeItems: 'center', zIndex: 20
      }}
    >
      {icon}
    </PressableScale>
  )
}
