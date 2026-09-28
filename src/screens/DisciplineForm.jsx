import { useEffect, useState } from 'react'
import Sheet from '../components/Sheet.jsx'
import { PressableScale, Field, inputStyle } from '../components/primitives.jsx'
import { DISCIPLINE_STATUSES } from '../lib/disciplines.js'

const EMPTY = { number: '', title: '', professor: '', period: '', status: 'pendente' }

/**
 * Criar / editar disciplina. O curso NÃO é escolhido aqui: a disciplina sempre
 * nasce dentro do programa aberto na tela (nenhum curso é criado por este fluxo).
 */
export default function DisciplineForm({ open, onClose, initial, onSubmit, onDelete }) {
  const [v, setV] = useState(EMPTY)
  const [error, setError] = useState('')
  const editing = !!initial

  useEffect(() => {
    if (!open) return
    setError('')
    setV(initial
      ? {
          number: initial.number ?? '', title: initial.title || '', professor: initial.professor || '',
          period: initial.period || '', status: initial.status || 'pendente'
        }
      : EMPTY)
  }, [open, initial])

  const set = (k) => (e) => setV((s) => ({ ...s, [k]: e.target.value }))
  const valid = v.title.trim().length > 0

  async function submit() {
    if (!valid) return
    try {
      await onSubmit({
        number: v.number === '' ? null : Number(v.number),
        title: v.title.trim(),
        professor: v.professor.trim() || null,
        period: v.period || null,
        status: v.status
      })
      onClose()
    } catch (e) {
      setError(e?.message || String(e))
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title={editing ? 'Editar disciplina' : 'Nova disciplina'}>
      <div style={{ display: 'grid', gridTemplateColumns: '96px minmax(0, 1fr)', gap: 'var(--space-sm)', marginBottom: 'var(--space-md)' }}>
        <Field label="Número">
          <input value={v.number} onChange={set('number')} type="number" inputMode="numeric" min="0" placeholder="7" style={inputStyle} />
        </Field>
        <Field label="Nome">
          <input value={v.title} onChange={set('title')} placeholder="ex.: Machine learning" autoFocus style={inputStyle} />
        </Field>
      </div>
      <Field label="Professor(a)" style={{ marginBottom: 'var(--space-md)' }}>
        <input value={v.professor} onChange={set('professor')} placeholder="Nomes separados por vírgula" style={inputStyle} />
      </Field>
      <Field label="Mês da disciplina" style={{ marginBottom: 'var(--space-md)' }}>
        <input value={v.period} onChange={set('period')} type="month" style={inputStyle} />
      </Field>
      <span className="t-label tsec" style={{ display: 'block', marginBottom: 8 }}>Situação</span>
      <div style={{ display: 'flex', gap: 'var(--space-xs)', flexWrap: 'wrap', marginBottom: 'var(--space-md)' }}>
        {DISCIPLINE_STATUSES.map((s) => (
          <PressableScale key={s.value} onClick={() => setV((st) => ({ ...st, status: s.value }))} className="chip" data-active={v.status === s.value}>
            {s.label}
          </PressableScale>
        ))}
      </div>
      <p className="t-body tsec section-note">
        O número é o da disciplina no portal: é ele que liga esta disciplina às aulas e ao tempo registrado.
      </p>
      {error && <p className="t-body" style={{ color: 'var(--text)', margin: '0 0 var(--space-sm)' }}>{error}</p>}
      <button className="btn btn-primary btn-block" onClick={submit} disabled={!valid}>
        {editing ? 'Salvar alterações' : 'Criar disciplina'}
      </button>
      {editing && onDelete && (
        <button
          className="btn btn-ghost btn-block"
          style={{ marginTop: 'var(--space-sm)', color: 'var(--text-secondary)' }}
          onClick={() => {
            if (!window.confirm('Excluir esta disciplina? As notas e tarefas continuam, só deixam de estar ligadas a ela. Os arquivos dela saem do servidor.')) return
            onDelete(); onClose()
          }}
        >
          Excluir disciplina
        </button>
      )}
    </Sheet>
  )
}
