import { PressableScale } from './primitives.jsx'

/** Ícones lineares simples (stroke = currentColor). Compartilhado com a SideRail. */
export const NavIcon = ({ name }) => {
  const common = { width: 22, height: 22, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' }
  const paths = {
    today: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
    courses: <><path d="M4 5h11a2 2 0 0 1 2 2v12" /><path d="M4 5v12a2 2 0 0 0 2 2h11" /><path d="M8 9h5" /></>,
    session: <><circle cx="12" cy="13" r="7" /><path d="M12 13V9M9 2h6" /></>,
    notes: <><path d="M5 4h10l4 4v12H5z" /><path d="M15 4v4h4M8 13h7M8 16h5" /></>,
    calendar: <><rect x="3.5" y="5" width="17" height="15" rx="2" /><path d="M3.5 9h17M8 3v4M16 3v4" /></>,
    review: <><path d="M4 6.5A2.5 2.5 0 0 1 6.5 4H11v15H6.5A2.5 2.5 0 0 0 4 21.5z" /><path d="M20 6.5A2.5 2.5 0 0 0 17.5 4H13v15h4.5a2.5 2.5 0 0 1 2.5 2.5z" /></>,
    more: <><circle cx="6" cy="12" r="1.4" /><circle cx="12" cy="12" r="1.4" /><circle cx="18" cy="12" r="1.4" /></>,
    // --- Lugares. Ficam aqui, e nao num set proprio do app, para a navegacao
    // dos dois apps ser desenhada pela MESMA mao: mesmo peso de traco, mesma
    // caixa de 24. Dois conjuntos de icones na mesma casca denunciam a costura.
    compass: <><circle cx="12" cy="12" r="8.5" /><path d="M15 9l-2 4.2L9 15l2-4.2z" /></>,
    map: <><path d="M9 4L3.5 6.4v13L9 17l6 2.6 5.5-2.4v-13L15 6.4z" /><path d="M9 4v13M15 6.4v13.2" /></>,
    heart: <path d="M12 20s-7-4.4-7-9.2A4 4 0 0 1 12 8a4 4 0 0 1 7 2.8C19 15.6 12 20 12 20z" />,
    grid: <><rect x="4" y="4" width="7" height="7" rx="1.5" /><rect x="13" y="4" width="7" height="7" rx="1.5" /><rect x="4" y="13" width="7" height="7" rx="1.5" /><rect x="13" y="13" width="7" height="7" rx="1.5" /></>,
    // Controles deslizantes, e nao a engrenagem: a engrenagem so fecha bem com
    // traco grosso, e aqui todo icone tem 1.7 de traco.
    settings: <><path d="M4 8h9M17 8h3M4 16h3M11 16h9" /><circle cx="15" cy="8" r="2" /><circle cx="9" cy="16" r="2" /></>,
    hub: <><circle cx="12" cy="12" r="2.6" /><circle cx="12" cy="4.6" r="1.8" /><circle cx="19.4" cy="16" r="1.8" /><circle cx="4.6" cy="16" r="1.8" /><path d="M12 9.4V6.4M13.6 13.4l4.2 1.8M10.4 13.4l-4.2 1.8" /></>
  }
  return <svg {...common}>{paths[name]}</svg>
}

export const NAV_TABS = [
  { key: 'today', label: 'Hoje', icon: 'today' },
  { key: 'courses', label: 'Cursos', icon: 'courses' },
  { key: 'session', label: 'Sessão', icon: 'session' },
  { key: 'calendar', label: 'Agenda', icon: 'calendar' },
  { key: 'notes', label: 'Notas', icon: 'notes' },
  { key: 'review', label: 'Revisão', icon: 'review' },
  { key: 'more', label: 'Mais', icon: 'more' }
]

/** `tabs` vem do app ativo: Estudos e Lugares tem navegacoes diferentes e a mesma casca. */
export default function TabBar({ active, onChange, tabs = NAV_TABS }) {
  return (
    <nav
      className="tab-bar"
      style={{
        position: 'sticky', bottom: 0, zIndex: 15,
        background: 'color-mix(in srgb, var(--surface) 92%, transparent)',
        backdropFilter: 'blur(12px)',
        borderTop: '1px solid var(--border)',
        gridTemplateColumns: `repeat(${tabs.length}, 1fr)`,
        paddingBottom: 'env(safe-area-inset-bottom)'
      }}
    >
      {tabs.map((t) => {
        const isActive = active === t.key
        return (
          <PressableScale
            key={t.key}
            onClick={() => onChange(t.key)}
            aria-current={isActive ? 'page' : undefined}
            style={{
              background: 'none', border: 'none',
              padding: '10px 0 8px', position: 'relative',
              display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4,
              color: isActive ? 'var(--text)' : 'var(--text-tertiary)'
            }}
          >
            {/* Barra ativa em degradê (ESPEC §7.1 ponto 3) */}
            <span
              style={{
                position: 'absolute', top: 0, width: 26, height: 3, borderRadius: 999,
                background: isActive ? 'var(--brand-gradient)' : 'transparent',
                transition: 'background var(--motion-base)'
              }}
            />
            <NavIcon name={t.icon} />
            <span className="t-microLabel uppercase">{t.label}</span>
          </PressableScale>
        )
      })}
    </nav>
  )
}
