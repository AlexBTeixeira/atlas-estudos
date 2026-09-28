import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db.js'
import { useApp } from '../state/store.jsx'
import { PressableScale, Logo, MetaLabel } from '../components/primitives.jsx'
import CategoryGlyph from '../components/CategoryGlyph.jsx'
import { NavIcon } from '../components/TabBar.jsx'
import { APPS } from './apps.js'
import { localDayKey } from '../lib/time.js'
import './hub.css'

/**
 * O hub: a porta da casa.
 *
 * Cada app aparece com um número VIVO — o que está esperando por você hoje, não
 * um total acumulado. "47 lugares" é um troféu; "3 revisões vencidas" é um
 * motivo para entrar. Um hub que só lista nomes é um menu; com o estado de cada
 * app, ele responde à pergunta que a pessoa realmente tem ao abrir.
 */
export default function Hub() {
  const { setApp, syncNow, syncing, openSettings } = useApp()
  const stats = useHubStats()

  const hour = new Date().getHours()
  const greeting = hour < 5 ? 'Boa madrugada' : hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite'

  return (
    <div className="hub">
      <header className="hub-head">
        <Logo size={30} onSync={syncNow} syncing={syncing} />
        <MetaLabel>{new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })}</MetaLabel>
        {/* As configuracoes da casa entram pela porta da casa. */}
        <PressableScale onClick={openSettings} aria-label="Configurações" className="hub-settings">
          <NavIcon name="settings" />
        </PressableScale>
      </header>

      <main className="hub-main">
        <h1 className="t-hero hub-hero">
          {greeting}<span className="brand-text">.</span><br />
          <span className="hub-hero-sub">O que vai ser hoje?</span>
        </h1>

        <div className="hub-grid">
          {APPS.map((app) => {
            const s = stats[app.id]
            return (
              <PressableScale key={app.id} onClick={() => setApp(app.id)} className="hub-card">
                <span className="hub-card-mark"><CategoryGlyph shape={app.shape} size={26} /></span>

                <span className="hub-card-body">
                  <span className="t-sectionTitle" style={{ display: 'block' }}>
                    {app.name}<span className="brand-text">.</span>
                  </span>
                  <span className="t-body tsec" style={{ display: 'block', marginTop: 4 }}>{app.tagline}</span>
                </span>

                <span className="hub-card-stats">
                  {(s?.rows || []).map((row) => (
                    <span key={row.label} className="hub-stat" data-live={row.live ? '' : undefined}>
                      <span className="t-bigNumber hub-stat-value">{row.value}</span>
                      <span className="t-microLabel uppercase tter">{row.label}</span>
                    </span>
                  ))}
                </span>

                <span className="hub-card-go"><NavIcon name="more" /></span>
              </PressableScale>
            )
          })}
        </div>

        <p className="hub-note t-body tsec">
          Os dois apps dividem o mesmo banco, a mesma sincronização e a mesma identidade — e nada mais.
          Cada um tem a navegação e os dados que só fazem sentido dentro dele.
        </p>
      </main>

      <footer className="hub-foot">
        <MetaLabel>Local-first · funciona offline · sincroniza sozinho</MetaLabel>
      </footer>
    </div>
  )
}

/**
 * Números do hub. Tudo é lido do Dexie (nunca da rede): o hub é a primeira
 * tela e não pode esperar o servidor para desenhar.
 */
function useHubStats() {
  const today = localDayKey()

  const estudos = useLiveQuery(async () => {
    const [notes, dueReview, tasks, gam] = await Promise.all([
      db.notes.count(),
      db.review_items.where('due_date').belowOrEqual(today).count(),
      db.tasks.toArray(),
      db.gamification.get(1)
    ])
    const pendingTasks = tasks.filter((t) => t.status !== 'done' && t.due_date && t.due_date <= today).length
    return {
      rows: [
        // "Revisar hoje" vem primeiro porque é o único que vence: nota e streak
        // continuam lá amanhã, a revisão atrasa.
        { label: 'revisar hoje', value: dueReview, live: dueReview > 0 },
        { label: 'notas', value: notes },
        { label: pendingTasks ? 'prazos hoje' : 'dias seguidos', value: pendingTasks || (gam?.streak_count ?? 0), live: pendingTasks > 0 }
      ]
    }
  }, [today], null)

  const lugares = useLiveQuery(async () => {
    const [places, visits] = await Promise.all([db.places.toArray(), db.place_visits.toArray()])
    const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString()
    const thisMonth = visits.filter((v) => v.date >= monthStart).length
    return {
      rows: [
        { label: 'lugares', value: places.filter((p) => p.status === 'visited').length },
        { label: 'quero ir', value: places.filter((p) => p.status === 'wishlist').length },
        { label: 'saídas no mês', value: thisMonth, live: thisMonth > 0 }
      ]
    }
  }, [], null)

  return { estudos, lugares }
}
