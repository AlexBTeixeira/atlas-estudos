import { buildContributions, HEAT_START } from '../lib/contributions.js'
import { MetaLabel } from './primitives.jsx'

/**
 * Heatmap de constância (estilo GitHub). Intensidade por VALOR da tinta, não por
 * matiz (ESPEC §7.5). O dia de hoje recebe um anel de marca (momento especial).
 * Rola na horizontal quando não cabe. Acessível via resumo textual + title por célula.
 */
const WEEKDAYS = ['Seg', '', 'Qua', '', 'Sex', '', '']

export default function ContributionGraph({ sessions, start = HEAT_START }) {
  const { columns, monthLabels, activeDays, totalMinutes, weeks: span } = buildContributions(sessions, { start })
  const hours = Math.floor(totalMinutes / 60)
  const summary = `Você estudou em ${activeDays} ${activeDays === 1 ? 'dia' : 'dias'} nas últimas ${span} semanas` +
    (hours > 0 ? `, somando ${hours}h.` : '.')

  return (
    <div className="card" style={{ padding: 'var(--space-md)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 'var(--space-sm)' }}>
        <MetaLabel>{activeDays} dias ativos</MetaLabel>
        <MetaLabel>{hours > 0 ? `${hours}h focadas` : '—'}</MetaLabel>
      </div>

      <div className="heat-scroll">
        <div className="heat-inner" role="img" aria-label={summary}>
          {/* Rótulos de mês */}
          <div className="heat-months">
            <div className="heat-wd-spacer" />
            {monthLabels.map((m) => (
              <span key={m.col} className="heat-month t-microLabel uppercase tter">{m.label}</span>
            ))}
          </div>
          <div className="heat-body">
            {/* Rótulos de dia da semana */}
            <div className="heat-col heat-wd">
              {WEEKDAYS.map((d, i) => (
                <span key={i} className="t-microLabel uppercase tter" style={{ lineHeight: '11px', height: 11 }}>{d}</span>
              ))}
            </div>
            {columns.map((col, ci) => (
              <div key={ci} className="heat-col">
                {col.map((cell) => (
                  <span
                    key={cell.dayKey}
                    className={cellClass(cell)}
                    title={cell.isFuture ? '' : `${cell.minutes} min — ${fmt(cell.dayKey)}`}
                  />
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Legenda */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 'var(--space-sm)', justifyContent: 'flex-end' }}>
        <MetaLabel>menos</MetaLabel>
        {[0, 1, 2, 3, 4].map((l) => <span key={l} className={`heat-cell l${l}`} />)}
        <MetaLabel>mais</MetaLabel>
      </div>
    </div>
  )
}

function cellClass(cell) {
  let c = `heat-cell l${cell.level}`
  if (cell.isFuture) c += ' future'
  if (cell.isToday) c += ' today'
  return c
}

/** 'YYYY-MM-DD' → 'DD/MM'. */
function fmt(key) {
  return `${key.slice(8, 10)}/${key.slice(5, 7)}`
}
