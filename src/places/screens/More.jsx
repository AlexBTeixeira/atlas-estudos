import { useEffect, useState } from 'react'
import { Screen, ScrollArea, PressableScale, MetaLabel } from '../../components/primitives.jsx'
import Sheet from '../../components/Sheet.jsx'
import { useApp } from '../../state/store.jsx'
import { usePlaces } from '../state.jsx'
import { PlacesHeader } from '../components/bits.jsx'
import Icon from '../components/Icon.jsx'
import { exportJson, exportCsv } from '../lib/places-export.js'
import { clearAllPlaces, syncPlacesNow, visitsToRedistribute, redistributeVisitDates } from '../db/places-repo.js'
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
 * "Mais" — o resto do app e o que é configuração DESTE app.
 *
 * No app nativo eram duas telas (`more` e `settings`), e a segunda só tinha
 * tema, exportação e limpeza. O tema (e a navegação, a sincronização, o token)
 * é do Atlas inteiro e vive nas Configurações do Atlas, alcançáveis pelo atalho
 * do topo; aqui ficam as coisas que só existem por causa dos lugares —
 * importação da planilha, fotos, datas das visitas, apagar o acervo.
 */
export default function More() {
  const { places, push, notify } = usePlaces()
  const { syncNow, syncing, openSettings } = useApp()
  const [confirmClear, setConfirmClear] = useState(false)
  const [confirmDates, setConfirmDates] = useState(null) // { days, visits } quando há o que redistribuir
  const [usage, setUsage] = useState(null)
  const [busy, setBusy] = useState(null)

  const stats = computeStats(places)

  useEffect(() => { photoStorageUsage().then(setUsage).catch(() => {}) }, [places])

  /**
   * Datas de visita empilhadas no dia da importação. A checagem roda sob
   * demanda (e não a cada abertura) porque varre a tabela inteira de visitas —
   * e porque isto é um conserto de uma vez, não um estado da tela.
   */
  const checkDates = async () => {
    const r = await visitsToRedistribute()
    if (!r.visits.length) { notify('Nenhuma data empilhada — o histórico já está espalhado.'); return }
    setConfirmDates(r)
  }

  const runRedistribute = async () => {
    setConfirmDates(null)
    const n = await redistributeVisitDates()
    notify(`${n} ${n === 1 ? 'visita redistribuída' : 'visitas redistribuídas'} entre 2020 e hoje.`)
  }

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

        {/* Mesmo atalho, mesma posição que no "Mais" do Estudos: o que vale para
            os dois apps se procura no mesmo lugar em qualquer um deles. */}
        <PressableScale onClick={openSettings} className="card card-pad settings-link" style={{ marginTop: 'var(--space-lg)' }}>
          <span className="place-info-icon"><Icon name="sliders" size={16} /></span>
          <span style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
            <span className="t-bodyEmphasis" style={{ display: 'block' }}>Configurações do Atlas</span>
            <MetaLabel>Tema · navegação · sincronização · acesso ao servidor</MetaLabel>
          </span>
          <Icon name="chevron" size={12} />
        </PressableScale>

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
          >
            <span className="place-info-icon"><Icon name="download" size={16} /></span>
            <span style={{ flex: 1, textAlign: 'left' }}>
              <span className="t-cardTitle" style={{ display: 'block', fontSize: 15 }}>Exportar planilha (CSV)</span>
              <MetaLabel>Para abrir no Excel ou no Sheets</MetaLabel>
            </span>
          </PressableScale>

          {/* Conserto da importação sem datas: ela carimbava o dia da própria
              importação em todas as visitas, e o acervo inteiro virava um pico
              único no gráfico de ritmo. */}
          <PressableScale onClick={checkDates} data-last="">
            <span className="place-info-icon"><Icon name="calendar" size={16} /></span>
            <span style={{ flex: 1, textAlign: 'left' }}>
              <span className="t-cardTitle" style={{ display: 'block', fontSize: 15 }}>Espalhar datas das visitas</span>
              <MetaLabel>Para o que a importação empilhou num dia só</MetaLabel>
            </span>
            <Icon name="chevron" size={12} />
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

      <Sheet open={!!confirmDates} onClose={() => setConfirmDates(null)} title="Espalhar datas das visitas">
        <p className="t-body tsec" style={{ marginTop: 0 }}>
          {confirmDates?.visits.length} visitas estão carimbadas no dia em que a planilha foi importada
          {confirmDates?.days.length === 1
            ? ` (${new Date(confirmDates.days[0].day + 'T12:00:00').toLocaleDateString('pt-BR')})`
            : ` (${confirmDates?.days.length} dias de importação)`}.
          Elas serão sorteadas entre <strong>01/01/2020 e hoje</strong>, em ordem dentro de cada lugar.
        </p>
        <p className="t-body tsec">
          As datas reais não existem em lugar nenhum — isto é uma reconstrução, feita para o histórico
          ter a forma de um histórico em vez de um pico único. Notas, fotos e comentários das visitas
          não são tocados, e você pode reescrever qualquer data à mão depois.
        </p>
        <div style={{ display: 'flex', gap: 8, marginTop: 'var(--space-lg)' }}>
          <PressableScale onClick={() => setConfirmDates(null)} className="btn btn-ghost" style={{ flex: 1 }}>Cancelar</PressableScale>
          <PressableScale onClick={runRedistribute} className="btn btn-grad" style={{ flex: 1 }}>Espalhar</PressableScale>
        </div>
      </Sheet>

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
