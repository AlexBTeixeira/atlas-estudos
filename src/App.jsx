import { lazy, Suspense } from 'react'
import { useApp } from './state/store.jsx'
import TabBar, { NAV_TABS } from './components/TabBar.jsx'
import SideRail from './components/SideRail.jsx'
import TopBar from './components/TopBar.jsx'
import ToastHost from './components/Toasts.jsx'
import Hub from './hub/Hub.jsx'
import { AppSwitcher, AppSwitcherBar } from './hub/AppSwitcher.jsx'
import Dashboard from './screens/Dashboard.jsx'
import Courses from './screens/Courses.jsx'
import CourseDetail from './screens/CourseDetail.jsx'
import SessionScreen from './screens/Session.jsx'
import Calendar from './screens/Calendar.jsx'
import Notes from './screens/Notes.jsx'
import Graph from './screens/Graph.jsx'
import Review from './screens/Review.jsx'
import NoteDetail from './screens/NoteDetail.jsx'
import DisciplineDetail from './screens/DisciplineDetail.jsx'
import Settings from './screens/Settings.jsx'
import AgentScreen from './screens/Agent.jsx'
import GeneralSettings from './screens/GeneralSettings.jsx'

/**
 * Atlas — hub pessoal com dois apps.
 *
 * `App` só decide QUAL app está aberto. Cada um monta a própria casca (trilha
 * lateral, abas, telas), porque as navegações são diferentes de verdade: sete
 * seções em Estudos, quatro em Lugares. O que eles compartilham — identidade,
 * banco, sincronização, toasts — é o que já estava embaixo.
 *
 * Lugares entra por `lazy`: quem abre o Atlas para estudar não deve baixar o
 * Leaflet e o mapa. Isso é a razão prática de o hub existir como arquitetura, e
 * não só como uma tela de menu.
 */
const PlacesApp = lazy(() => import('./places/PlacesApp.jsx'))

const SCREENS = {
  today: Dashboard,
  courses: Courses,
  session: SessionScreen,
  calendar: Calendar,
  notes: Notes,
  graph: Graph,
  review: Review,
  more: Settings,
  agent: AgentScreen
}

// "Grafo" é uma visão irmã de "Notas": a navegação continua marcando Notas.
// "Agente" (fila do portal) é ferramenta, não destino diário: mora em "Mais".
const NAV_ALIAS = { graph: 'notes', agent: 'more' }

export default function App() {
  const { app, toasts, dismissToast, ready, settingsOpen, closeSettings } = useApp()

  // Espera o bootstrap antes de escolher a tela: sem isso o hub pisca por um
  // quadro antes de o app salvo em settings ser lido.
  if (!ready) return <div className="app-shell" />

  return (
    <>
      {app === 'hub' ? (
        <Hub />
      ) : app === 'lugares' ? (
        <Suspense fallback={<AppLoading />}>
          <PlacesApp />
        </Suspense>
      ) : (
        <EstudosApp />
      )}
      {/* Configurações do Atlas: uma camada sobre QUALQUER app (inclusive o
          hub), porque o que está nela — tema, navegação, sincronização, acesso
          ao servidor — não pertence a nenhum dos dois. */}
      {settingsOpen && <GeneralSettings onClose={closeSettings} />}
      <ToastHost toasts={toasts} onDismiss={dismissToast} />
    </>
  )
}

/** Atlas Estudos — a casca original, agora um dos apps do hub. */
function EstudosApp() {
  const { tab, setTab, overlay, closeOverlay, needsAuth, headerNav, openSettings } = useApp()
  const Active = SCREENS[tab] || Dashboard
  const navTab = NAV_ALIAS[tab] || tab

  return (
    <div className={`app-shell ${headerNav ? 'nav-header' : 'nav-side'}`}>
      {headerNav
        ? <TopBar active={navTab} onChange={setTab} switcher={<AppSwitcher variant="bar" />} />
        : <SideRail active={navTab} onChange={setTab} switcher={<AppSwitcher />} />}

      <main className="app-main">
        <AppSwitcherBar />
        {/* O token do servidor vive nas Configurações do Atlas — o banner leva
            direto para lá, e não para a aba "Mais" do Estudos. */}
        {needsAuth && <AuthBanner onResolve={openSettings} />}
        <Active />

        {overlay?.type === 'course' && <CourseDetail key={overlay.id} id={overlay.id} onClose={closeOverlay} />}
        {overlay?.type === 'discipline' && <DisciplineDetail key={overlay.id} id={overlay.id} onClose={closeOverlay} />}
        {overlay?.type === 'note' && <NoteDetail key={overlay.id} id={overlay.id} onClose={closeOverlay} />}
      </main>

      <TabBar active={navTab} onChange={setTab} tabs={NAV_TABS} />
    </div>
  )
}

/** Enquanto o bundle de Lugares baixa (só a primeira vez; depois vem do cache). */
function AppLoading() {
  return (
    <div className="app-shell" style={{ display: 'grid', placeItems: 'center' }}>
      <span className="t-meta uppercase tter">Abrindo Lugares…</span>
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
