import { useMemo } from 'react'
import { ScrollArea, PressableScale, MetaLabel } from '../../components/primitives.jsx'
import { usePlaces } from '../state.jsx'
import { PlacesHeader, CategoryMark, Photo } from '../components/bits.jsx'
import Icon from '../components/Icon.jsx'
import { categoryInfo } from '../lib/categories.js'
import {
  computeStats, buildHeatmap, buildMonthlyVisits,
  buildCategoryBreakdown, pickPlaceOfMonth, topVisited
} from '../lib/stats.js'

/**
 * "Seu atlas" — o painel editorial de Lugares.
 *
 * Não é um dashboard de métricas: é uma página de revista sobre o próprio ano.
 * Por isso o número grande vem antes do gráfico e as seções têm nome de matéria
 * ("Ritmo", "Onde foi", "Os de sempre") em vez de rótulo de métrica.
 */
export default function Stats() {
  const { places, catMap, isDark, push, back } = usePlaces()

  const stats = useMemo(() => computeStats(places), [places])
  const monthly = useMemo(() => buildMonthlyVisits(places), [places])
  const heatmap = useMemo(() => buildHeatmap(places), [places])
  const breakdown = useMemo(() => buildCategoryBreakdown(places, catMap), [places, catMap])
  const ofMonth = useMemo(() => pickPlaceOfMonth(places), [places])
  const top = useMemo(() => topVisited(places), [places])
  const peak = useMemo(() => {
    const max = Math.max(...monthly.map((m) => m.count), 0)
    return max > 0 ? monthly.find((m) => m.count === max) : null
  }, [monthly])

  const visitsIn12Months = monthly.reduce((s, m) => s + m.count, 0)

  if (places.length === 0) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
        <PlacesHeader title="Seu atlas" meta="Estatísticas" onBack={back} />
        <div style={{ textAlign: 'center', padding: 'var(--space-xxl) var(--space-lg)' }}>
          <span style={{ color: 'var(--text-tertiary)' }}><Icon name="chart" size={44} strokeWidth={1.3} /></span>
          <h2 className="t-sectionTitle" style={{ marginTop: 'var(--space-lg)' }}>Sem dados ainda.</h2>
          <p className="t-body tsec" style={{ maxWidth: 300, margin: '8px auto 0' }}>
            Cadastre lugares e registre visitas — os números aparecem sozinhos.
          </p>
        </div>
      </div>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <PlacesHeader title="Seu atlas" meta="Estatísticas" onBack={back} />
      <ScrollArea>
        <MetaLabel>{new Date().toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })}</MetaLabel>
        <h2 className="t-bigNumber" style={{ margin: '6px 0 0', fontSize: 36 }}>
          Em 12 meses,<br />você saiu{' '}
          <span className="brand-word">{visitsIn12Months} {visitsIn12Months === 1 ? 'vez' : 'vezes'}.</span>
        </h2>
        {peak && (
          <p className="t-body tsec" style={{ marginTop: 'var(--space-md)' }}>
            Comeu, bebeu, sentou em pracinha — e anotou tudo. O ritmo foi maior em{' '}
            <strong style={{ color: 'var(--text)' }}>{peak.label}</strong>, quando você foi {peak.count}{' '}
            {peak.count === 1 ? 'vez' : 'vezes'}.
          </p>
        )}

        <div className="places-stat-row">
          <Stat value={stats.totalPlaces} label="Lugares" />
          <Stat value={stats.totalPhotos} label="Fotos" />
          <Stat value={stats.avgRating.toFixed(1)} label="Nota média" />
        </div>

        {ofMonth && (
          <Section title="Lugar do mês">
            <PressableScale
              onClick={() => push('place', { id: ofMonth.place.id })}
              className="places-hero-card"
            >
              {ofMonth.place.gallery?.[0]
                ? <Photo photo={ofMonth.place.gallery[0]} alt="" style={{ width: '100%', height: '100%' }} />
                : <span className="place-img-empty"><Icon name="camera" size={34} /></span>}
              <span className="places-hero-veil" />
              <span className="places-hero-badge">
                {ofMonth.visitsThisMonth}× este mês
              </span>
              <span className="places-hero-foot">
                <span style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'rgba(255,255,255,0.85)' }}>
                  <CategoryMark info={categoryInfo(catMap, ofMonth.place.category)} size={11} isDark={isDark} />
                  <span className="t-microLabel uppercase">{categoryInfo(catMap, ofMonth.place.category).label}</span>
                </span>
                <span className="t-bigNumber clamp-2" style={{ fontSize: 28, color: '#fff', display: 'block', marginTop: 4 }}>
                  {ofMonth.place.name}
                </span>
                <span className="t-meta uppercase" style={{ color: 'rgba(255,255,255,0.7)' }}>
                  {ofMonth.place.rating > 0 ? `${ofMonth.place.rating.toFixed(1)} ★ · ` : ''}
                  {ofMonth.place.visits.length} visitas no total
                </span>
              </span>
            </PressableScale>
          </Section>
        )}

        <Section title="Ritmo" aside="Últimos 12 meses">
          <div className="card">
            <BarChart monthly={monthly} peakLabel={peak?.label} />
          </div>
        </Section>

        <Section title="Onde foi">
          <div className="card">
            {breakdown.length === 0 ? (
              <p className="t-body tsec" style={{ textAlign: 'center', margin: 0 }}>Nenhuma visita registrada ainda.</p>
            ) : breakdown.map((item, i) => (
              <div key={item.id} style={{ margin: '10px 0' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                    <CategoryMark info={categoryInfo(catMap, item.id)} size={13} isDark={isDark} />
                    <span className="t-label clamp-1" style={{ fontWeight: 600 }}>{item.label}</span>
                  </span>
                  <span className="t-meta uppercase tsec" style={{ flexShrink: 0 }}>
                    {item.count} {item.count === 1 ? 'visita' : 'visitas'}
                  </span>
                </div>
                <div className="places-bar-track">
                  {/* Só a categoria líder ganha o degradê: é o "primeiro lugar",
                      e pintar todas transformaria a marca em cor de gráfico. */}
                  <span
                    className="places-bar-fill"
                    data-lead={i === 0 ? '' : undefined}
                    style={{ width: `${item.percent}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </Section>

        <Section title="Calendário" aside="365 dias">
          <div className="card">
            <Heatmap data={heatmap} />
            <div style={{ display: 'flex', alignItems: 'center', gap: 5, justifyContent: 'flex-end', marginTop: 10 }}>
              <MetaLabel micro>Menos</MetaLabel>
              {[0, 1, 2, 3].map((v) => (
                <span key={v} className="places-heat-cell" data-level={v} style={{ width: 9, height: 9 }} />
              ))}
              <MetaLabel micro>Mais</MetaLabel>
            </div>
          </div>
        </Section>

        {top.length > 0 && (
          <Section title="Os de sempre">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {top.map((p, i) => (
                <PressableScale
                  key={p.id}
                  onClick={() => push('place', { id: p.id })}
                  className="card"
                  style={{ display: 'flex', gap: 12, alignItems: 'center', textAlign: 'left', width: '100%' }}
                >
                  <span
                    className="t-bigNumber"
                    style={{ fontSize: 24, width: 34, flexShrink: 0, color: i < 3 ? 'var(--brand-end)' : 'var(--text-tertiary)' }}
                  >
                    {String(i + 1).padStart(2, '0')}
                  </span>
                  <span className="place-row-img" style={{ width: 44, height: 44 }}>
                    {p.gallery?.[0]
                      ? <Photo photo={p.gallery[0]} alt="" style={{ width: '100%', height: '100%' }} />
                      : <span className="place-img-empty"><Icon name="image" size={14} /></span>}
                  </span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span className="t-cardTitle clamp-1" style={{ display: 'block', fontSize: 14 }}>{p.name}</span>
                    <span className="t-meta uppercase tter clamp-1" style={{ display: 'block', marginTop: 3 }}>
                      {categoryInfo(catMap, p.category).label} · {p.visits.length} visitas
                      {p.rating > 0 ? ` · ${p.rating.toFixed(1)}★` : ''}
                    </span>
                  </span>
                </PressableScale>
              ))}
            </div>
          </Section>
        )}

        <div style={{ height: 'var(--space-xl)' }} />
      </ScrollArea>
    </div>
  )
}

function Section({ title, aside, children }) {
  return (
    <div style={{ marginTop: 'var(--space-xl)' }}>
      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 8, marginBottom: 'var(--space-sm)' }}>
        <h3 className="t-sectionTitle" style={{ margin: 0 }}>{title}<span className="brand-text">.</span></h3>
        {aside && <MetaLabel>{aside}</MetaLabel>}
      </div>
      {children}
    </div>
  )
}

function Stat({ value, label }) {
  return (
    <div className="card" style={{ textAlign: 'center', flex: 1, minWidth: 0 }}>
      <div className="t-bigNumber" style={{ fontSize: 26 }}>{value}</div>
      <MetaLabel>{label}</MetaLabel>
    </div>
  )
}

/** Doze barras. Só o pico recebe o degradê e o número — o resto é referência. */
function BarChart({ monthly, peakLabel }) {
  const max = Math.max(...monthly.map((m) => m.count), 1)
  return (
    <div>
      <div className="places-bars">
        {monthly.map((m, i) => (
          <div key={m.key} className="places-bar-col" title={`${m.label}: ${m.count}`}>
            {m.label === peakLabel && m.count > 0 && (
              <span className="t-microLabel" style={{ color: 'var(--brand-end)' }}>{m.count}</span>
            )}
            <span
              className="places-bar"
              data-peak={m.label === peakLabel && m.count > 0 ? '' : undefined}
              style={{ height: `${Math.max((m.count / max) * 100, 3)}%` }}
            />
          </div>
        ))}
      </div>
      <div className="places-bar-labels">
        {monthly.map((m, i) => (
          <span key={i} className="t-microLabel uppercase" data-peak={m.label === peakLabel ? '' : undefined}>
            {m.label}
          </span>
        ))}
      </div>
    </div>
  )
}

/**
 * Calendário de 365 dias em colunas de sete. Quatro níveis de intensidade —
 * mais que isso não se distingue num quadrado de 10px.
 */
function Heatmap({ data }) {
  const max = Math.max(...data.map((d) => d.count), 1)
  const cols = []
  for (let i = 0; i < data.length; i += 7) cols.push(data.slice(i, i + 7))
  const level = (c) => {
    if (!c) return 0
    const t = c / max
    return t < 0.34 ? 1 : t < 0.67 ? 2 : 3
  }
  return (
    <div style={{ overflowX: 'auto' }}>
      <div style={{ display: 'flex', gap: 2, minWidth: 'min-content' }}>
        {cols.map((col, ci) => (
          <div key={ci} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            {col.map((cell) => (
              <span
                key={cell.date}
                className="places-heat-cell"
                data-level={level(cell.count)}
                title={`${new Date(cell.date + 'T12:00').toLocaleDateString('pt-BR')}: ${cell.count} ${cell.count === 1 ? 'visita' : 'visitas'}`}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}
