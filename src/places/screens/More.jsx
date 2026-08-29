import { useEffect, useState } from 'react'
import { Screen, ScrollArea, PressableScale, MetaLabel } from '../../components/primitives.jsx'
import Sheet from '../../components/Sheet.jsx'
import { useApp } from '../../state/store.jsx'
import { usePlaces } from '../state.jsx'
import { PlacesHeader } from '../components/bits.jsx'
import Icon from '../components/Icon.jsx'
import { exportJson, exportCsv } from '../lib/places-export.js'
import { clearAllPlaces, syncPlacesNow } from '../db/places-repo.js'
import { photoStorageUsage, formatBytes } from '../lib/photos.js'
import { computeStats } from '../lib/stats.js'

const MENU = [
  { screen: 'stats', title: 'Estatísticas', subtitle: 'Sua história de visitas', icon: 'chart' },
  { screen: 'achievements', title: 'Conquistas', subtitle: 'O que já foi desbloqueado', icon: 'trophy' },
  { screen: 'random', title: 'Aonde ir?', subtitle: 'Sortear um lugar', icon: 'shuffle' },
  { screen: 'gallery', title: 'Galeria', subtitle: 'Todas as fotos', icon: 'image' },
  { screen: 'lists', title: 'Listas', subtitle: 'Coleções temáticas', icon: 'list' },
  { screen: 'categories', title: 'Categorias', subtitle: 'Padrão e personalizadas', icon: 'grid' }
]

/**
 * "Mais" — o resto do app e as configurações, na mesma tela.
 *
 * No app nativo eram duas (`more` e `settings`), e a segunda só tinha tema,
 * exportação e limpeza. Como o tema agora é do Atlas inteiro (fica em
 * Configurações do Estudos), sobrou pouco — e uma tela com três linhas não
 * justifica um nível a mais de navegação.
 */
export default function More() {
  const { places, push, notify } = usePlaces()
  const { syncNow, syncing } = useApp()
  const [confirmClear, setConfirmClear] = useState(false)
  const [usage, setUsage] = useState(null)
  const [busy, setBusy] = useState(null)

  const stats = computeStats(places)

  useEffect(() => { photoStorageUsage().then(setUsage).catch(() => {}) }, [places])

  const run = async (key, fn, ok) => {
    setBusy(key)
    try {
      const r = await fn()
      notify(typeof ok === 'function' ? ok(r) : ok)
    } catch (e) {
      notify(e?.message || 'Não deu certo. Tente de novo.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <Screen>
      <PlacesHeader title="Mais" meta="O resto do app" />
      <ScrollArea>
        <div className="places-stat-row" style={{ marginTop: 0 }}>
          <Stat value={stats.totalPlaces} label="Visitados" />
          <Stat value={stats.wishlist} label="Quero ir" />
          <Stat value={stats.totalVisits} label="Visitas" />
        </div>

        {/* Em telas largas as seções se repartem em duas colunas (.col-flow):
            são blocos independentes, e uma pilha única deixava metade do
            monitor vazia. */}
        <div className="col-flow" style={{ marginTop: 'var(--space-lg)' }}>
        <section className="section">
        <div className="card places-menu">
          {MENU.map((item, i) => (
            <PressableScale
              key={item.screen}
              onClick={() => push(item.screen)}
              data-last={i === MENU.length - 1 ? '' : undefined}
            >
              <span className="place-info-icon"><Icon name={item.icon} size={16} /></span>
              <span style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
                <span className="t-cardTitle" style={{ display: 'block', fontSize: 15 }}>{item.title}</span>
                <MetaLabel>{item.subtitle}</MetaLabel>
              </span>
              <Icon name="chevron" size={12} />
            </PressableScale>
          ))}
        </div>
        </section>

        <section className="section">
        <MetaLabel style={{ display: 'block', marginBottom: 'var(--space-xs)' }}>Dados</MetaLabel>
        <div className="card places-menu">
          <PressableScale onClick={() => push('import')}>
            <span className="place-info-icon"><Icon name="upload" size={16} /></span>
            <span style={{ flex: 1, textAlign: 'left' }}>
              <span className="t-cardTitle" style={{ display: 'block', fontSize: 15 }}>Importar</span>
              <MetaLabel>Planilha CSV ou backup JSON</MetaLabel>
            </span>
            <Icon name="chevron" size={12} />
          </PressableScale>

          <PressableScale
            onClick={() => run('json', exportJson, (n) => `Backup salvo · ${n} lugares.`)}
            disabled={busy === 'json'}
          >
            <span className="place-info-icon"><Icon name="download" size={16} /></span>
            <span style={{ flex: 1, textAlign: 'left' }}>
              <span className="t-cardTitle" style={{ display: 'block', fontSize: 15 }}>Exportar backup (JSON)</span>
              <MetaLabel>Lugares, visitas, listas e categorias</MetaLabel>
            </span>
          </PressableScale>

          <PressableScale
            onClick={() => run('csv', exportCsv, (n) => `CSV salvo · ${n} lugares.`)}
            disabled={busy === 'csv'}
            data-last=""
          >
            <span className="place-info-icon"><Icon name="download" size={16} /></span>
            <span style={{ flex: 1, textAlign: 'left' }}>
              <span className="t-cardTitle" style={{ display: 'block', fontSize: 15 }}>Exportar planilha (CSV)</span>
              <MetaLabel>Para abrir no Excel ou no Sheets</MetaLabel>
            </span>
          </PressableScale>
        </div>
        </section>

        <section className="section">
        <MetaLabel style={{ display: 'block', marginBottom: 'var(--space-xs)' }}>Sincronização</MetaLabel>
        <div className="card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span className="place-info-icon"><Icon name="refresh" size={16} /></span>
            <span style={{ flex: 1, minWidth: 0 }}>
              <span className="t-bodyEmphasis" style={{ display: 'block' }}>Fotos</span>
              <MetaLabel>
                {usage
                  ? `${usage.count} ${usage.count === 1 ? 'foto' : 'fotos'} · ${formatBytes(usage.bytes)}${usage.pending ? ` · ${usage.pending} a enviar` : ' · tudo enviado'}`
                  : 'Calculando…'}
              </MetaLabel>
            </span>
          </div>
          <p className="t-body tsec section-note" style={{ fontSize: 13, margin: 'var(--space-sm) 0 0' }}>
            As fotos ficam no seu navegador e no armazenamento do servidor. Tudo o mais sincroniza pelo mesmo
            caminho do Atlas Estudos — inclusive o duplo clique no logo.
          </p>
          <PressableScale
            onClick={() => run('sync', syncPlacesNow, (r) =>
              r?.pullFailed ? 'Servidor inalcançável. Nada foi perdido.'
                : `Sincronizado${r?.sent ? ` · ${r.sent} enviados` : ''}${r?.photos?.sent ? ` · ${r.photos.sent} fotos` : ''}.`)}
            disabled={busy === 'sync' || syncing}
            className="btn btn-ghost btn-block"
            style={{ marginTop: 'var(--space-sm)' }}
          >
            <Icon name="refresh" size={14} /> {busy === 'sync' ? 'Sincronizando…' : 'Sincronizar Lugares agora'}

          </PressableScale>
        </div>
        </section>

        <section className="section">
        <MetaLabel style={{ display: 'block', marginBottom: 'var(--space-xs)' }}>Zona de risco</MetaLabel>
        <PressableScale
          onClick={() => setConfirmClear(true)}
          className="card places-row-btn"
        >
          <span className="place-info-icon"><Icon name="warn" size={16} /></span>
          <span style={{ flex: 1, minWidth: 0 }}>
            <span className="t-cardTitle" style={{ display: 'block', fontSize: 15 }}>Apagar todos os lugares</span>
            <MetaLabel>Não toca no Atlas Estudos · irreversível</MetaLabel>
          </span>
        </PressableScale>
        </section>
        </div>

        <p className="t-meta uppercase tter" style={{ textAlign: 'center', marginTop: 'var(--space-xl)' }}>
          Lugares · Atlas pessoal
        </p>
      </ScrollArea>

      <Sheet open={confirmClear} onClose={() => setConfirmClear(false)} title="Apagar todos os lugares">
        <p className="t-body tsec" style={{ marginTop: 0 }}>
          {stats.totalPlaces + stats.wishlist} lugares, {stats.totalVisits} visitas e todas as fotos vão embora daqui
          e do servidor. Não dá para desfazer — exporte o backup antes se tiver qualquer dúvida.
        </p>
        <div style={{ display: 'flex', gap: 8, marginTop: 'var(--space-lg)' }}>
          <PressableScale onClick={() => setConfirmClear(false)} className="btn btn-ghost" style={{ flex: 1 }}>Cancelar</PressableScale>
          <PressableScale
            onClick={async () => {
              setConfirmClear(false)
              const n = await clearAllPlaces()
              notify(`${n} ${n === 1 ? 'lugar removido' : 'lugares removidos'}.`)
            }}
            className="btn btn-primary" style={{ flex: 1 }}
          >
            Apagar tudo
          </PressableScale>
        </div>
      </Sheet>
    </Screen>
  )
}

function Stat({ value, label }) {
  return (
    <div className="card" style={{ textAlign: 'center', flex: 1, minWidth: 0 }}>
      <div className="t-bigNumber" style={{ fontSize: 24 }}>{value}</div>
      <MetaLabel>{label}</MetaLabel>
    </div>
  )
}
