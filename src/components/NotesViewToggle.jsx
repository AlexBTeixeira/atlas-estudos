import { useApp } from '../state/store.jsx'
import { PressableScale } from './primitives.jsx'

/**
 * Alternância Lista ⇄ Grafo. As duas são telas irmãs da seção "Notas" — por isso
 * o item ativo da navegação continua sendo "Notas" nas duas (ver App.jsx).
 */
const VIEWS = [
  { key: 'notes', label: 'Lista', icon: ListIcon },
  { key: 'graph', label: 'Grafo', icon: GraphIcon }
]

export default function NotesViewToggle({ view }) {
  const { setTab } = useApp()
  return (
    <div className="seg" role="tablist" aria-label="Visualização das notas">
      {VIEWS.map((v) => {
        const on = view === v.key
        const Icon = v.icon
        return (
          <PressableScale
            key={v.key}
            role="tab"
            aria-selected={on}
            onClick={() => setTab(v.key)}
            className="seg-item"
            data-on={on || undefined}
          >
            <Icon />
            <span className="t-microLabel uppercase">{v.label}</span>
          </PressableScale>
        )
      })}
    </div>
  )
}

function ListIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true">
      <path d="M4 7h16M4 12h16M4 17h10" />
    </svg>
  )
}

function GraphIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <circle cx="12" cy="6" r="2.6" /><circle cx="5.5" cy="17" r="2.4" /><circle cx="18.5" cy="17" r="2.4" />
      <path d="M10.6 8.3 6.9 14.8M13.4 8.3l3.7 6.5M8 17h8" strokeLinecap="round" />
    </svg>
  )
}
