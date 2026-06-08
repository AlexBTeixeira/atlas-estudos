import { useMemo } from 'react'
import { PressableScale, MetaLabel } from './primitives.jsx'

/**
 * Calendário mensal (semana ISO: segunda → domingo). Trabalha em "espaço de dia
 * de calendário" (chaves 'YYYY-MM-DD'), sem conversão de fuso — o dueKey das tarefas
 * já é o dia local de SP. Marcadores neutros (forma/contagem, nunca cor); HOJE ganha
 * um anel sóbrio e o dia selecionado, fundo de destaque.
 *
 * Props: month {y, m(1-12)}, tasksByDay (Map dueKey → tasks[]), selectedDay, todayKey,
 *        onSelectDay(dayKey), onPrev, onNext, onToday.
 */
const WEEKDAYS = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom']
const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro']

const pad = (n) => String(n).padStart(2, '0')
const keyOf = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`

export default function MonthCalendar({ month, tasksByDay, selectedDay, todayKey, onSelectDay, onPrev, onNext, onToday }) {
  const { y, m } = month

  // 42 células (6 semanas) a partir da segunda-feira que abre a grade do mês.
  const cells = useMemo(() => {
    const firstDow = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7 // segunda=0
    const start = new Date(Date.UTC(y, m - 1, 1 - firstDow))
    return Array.from({ length: 42 }, (_, i) => {
      const d = new Date(start.getTime() + i * 86400000)
      const yy = d.getUTCFullYear(), mm = d.getUTCMonth() + 1, dd = d.getUTCDate()
      return { key: keyOf(yy, mm, dd), day: dd, inMonth: mm === m }
    })
  }, [y, m])

  return (
    <div className="card" style={{ padding: 'var(--space-md)' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 'var(--space-md)' }}>
        <h2 className="t-sectionTitle" style={{ margin: 0 }}>{MONTHS[m - 1]} {y}</h2>
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-xs)' }}>
          <PressableScale onClick={onToday} className="chip">Hoje</PressableScale>
          <PressableScale onClick={onPrev} className="chip" aria-label="Mês anterior" style={{ width: 34, padding: 0, display: 'grid', placeItems: 'center' }}>‹</PressableScale>
          <PressableScale onClick={onNext} className="chip" aria-label="Próximo mês" style={{ width: 34, padding: 0, display: 'grid', placeItems: 'center' }}>›</PressableScale>
        </div>
      </div>

      <div className="cal-grid" style={{ marginBottom: 6 }}>
        {WEEKDAYS.map((w) => (
          <div key={w} style={{ textAlign: 'center', padding: '2px 0' }}><MetaLabel micro>{w}</MetaLabel></div>
        ))}
      </div>

      <div className="cal-grid">
        {cells.map((c) => {
          const tasks = tasksByDay.get(c.key) || []
          const pending = tasks.filter((t) => t.status !== 'done').length
          const isToday = c.key === todayKey
          const isSelected = c.key === selectedDay
          const isPast = c.key < todayKey
          const overdue = isPast && pending > 0
          return (
            <PressableScale
              as="div"
              key={c.key}
              onClick={() => onSelectDay(isSelected ? null : c.key)}
              className="cal-cell"
              data-selected={isSelected || undefined}
              data-today={isToday || undefined}
              style={{ opacity: c.inMonth ? 1 : 0.32 }}
            >
              <span className="t-body" style={{ fontWeight: isToday ? 700 : 400, fontSize: 14 }}>{c.day}</span>
              <div className="cal-dots">
                {tasks.length > 0 && (
                  <span
                    className="cal-dot"
                    title={`${tasks.length} ${tasks.length === 1 ? 'tarefa' : 'tarefas'}`}
                    data-empty={pending === 0 || undefined}
                    data-overdue={overdue || undefined}
                  />
                )}
                {tasks.length > 1 && <span className="t-microLabel tter" style={{ fontSize: 9 }}>{tasks.length}</span>}
              </div>
            </PressableScale>
          )
        })}
      </div>
    </div>
  )
}
