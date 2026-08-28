import { useApp } from './state/store.jsx'
import TabBar from './components/TabBar.jsx'
import SideRail from './components/SideRail.jsx'
import TopBar from './components/TopBar.jsx'
import ToastHost from './components/Toasts.jsx'
import Dashboard from './screens/Dashboard.jsx'
import Courses from './screens/Courses.jsx'
import CourseDetail from './screens/CourseDetail.jsx'
import SessionScreen from './screens/Session.jsx'
import Calendar from './screens/Calendar.jsx'
import Notes from './screens/Notes.jsx'
import Graph from './screens/Graph.jsx'
import Review from './screens/Review.jsx'
import NoteDetail from './screens/NoteDetail.jsx'
import Settings from './screens/Settings.jsx'

const SCREENS = {
  today: Dashboard,
  courses: Courses,
  session: SessionScreen,
  calendar: Calendar,
  notes: Notes,
  graph: Graph,
  review: Review,
  more: Settings
}

// "Grafo" é uma visão irmã de "Notas": a navegação continua marcando Notas.
const NAV_ALIAS = { graph: 'notes' }

export default function App() {
  const { tab, setTab, overlay, closeOverlay, toasts, dismissToast, needsAuth, ready, headerNav } = useApp()
  const Active = SCREENS[tab] || Dashboard
  const navTab = NAV_ALIAS[tab] || tab

  return (
    <div className={`app-shell ${headerNav ? 'nav-header' : 'nav-side'}`}>
      {/* Desktop: ou trilha lateral (padrão) ou navegação em header (toggle em Configurações). */}
      {headerNav ? <TopBar active={navTab} onChange={setTab} /> : <SideRail active={navTab} onChange={setTab} />}

      <main className="app-main">
        {needsAuth && tab !== 'more' && <AuthBanner onResolve={() => setTab('more')} />}
        {ready && <Active />}

        {overlay?.type === 'course' && <CourseDetail id={overlay.id} onClose={closeOverlay} />}
        {overlay?.type === 'note' && <NoteDetail id={overlay.id} onClose={closeOverlay} />}
      </main>

      <TabBar active={navTab} onChange={setTab} />

      <ToastHost toasts={toasts} onDismiss={dismissToast} />
    </div>
  )
}

/** Aviso persistente quando o Worker responde 401 (token de acesso ausente/ inválido). */
function AuthBanner({ onResolve }) {
  return (
    <button
      onClick={onResolve}
      style={{
        display: 'flex', alignItems: 'center', gap: 'var(--space-sm)', width: '100%',
        textAlign: 'left', cursor: 'pointer', border: 'none',
        borderBottom: '1px solid var(--border)', background: 'var(--surface-muted)',
        padding: 'calc(env(safe-area-inset-top) + 10px) var(--space-lg) 10px'
      }}
    >
      <span style={{ width: 8, height: 8, borderRadius: 999, background: 'var(--brand-fallback)', flexShrink: 0 }} />
      <span style={{ flex: 1, minWidth: 0 }}>
        <span className="t-bodyEmphasis" style={{ display: 'block' }}>Acesso ao servidor bloqueado</span>
        <span className="t-meta uppercase tsec">Defina o token em Configurações para sincronizar e usar a IA</span>
      </span>
      <span className="tter" style={{ fontSize: 18, flexShrink: 0 }}>›</span>
    </button>
  )
}
