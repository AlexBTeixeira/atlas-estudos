import { useEffect, useState } from 'react'
import Sheet from '../components/Sheet.jsx'
import CategoryGlyph, { SHAPES } from '../components/CategoryGlyph.jsx'
import { MetaLabel, PressableScale, Field, inputStyle } from '../components/primitives.jsx'
import { COURSE_KINDS, COURSE_STATUSES } from '../lib/courses.js'

/**
 * Formulário de curso (criar e editar). Sheet → no desktop vira modal centralizado.
 * Conteúdo rola internamente para caber em telas baixas. Distinção por FORMA, não cor.
 */
const EMPTY = {
  name: '', shape: 'square', institution: '', url: '', kind: '',
  instructor: '', workload_hours: '', start_date: '', end_date: '', status: 'ativo'
}

export default function CourseForm({ open, onClose, initial, onSubmit }) {
  const [v, setV] = useState(EMPTY)
  const editing = !!initial

  // Reidrata ao abrir (criação parte do vazio; edição parte do curso).
  useEffect(() => {
    if (!open) return
    setV(initial ? { ...EMPTY, ...sanitize(initial) } : EMPTY)
  }, [open, initial])

  const set = (k) => (e) => setV((s) => ({ ...s, [k]: e.target.value }))
  const valid = v.name.trim().length > 0

  function submit() {
    if (!valid) return
    onSubmit({
      ...v,
      name: v.name.trim(),
      workload_hours: v.workload_hours === '' ? null : Math.max(0, Number(v.workload_hours) || 0)
    })
    onClose()
  }

  return (
    <Sheet open={open} onClose={onClose} title={editing ? 'Editar curso' : 'Novo curso'}>
      <div className="course-form-scroll">
        {/* Identidade */}
        <MetaLabel>Identidade</MetaLabel>
        <div style={{ height: 8 }} />
        <Field label="Nome" style={{ marginBottom: 'var(--space-md)' }}>
          <input value={v.name} onChange={set('name')} placeholder="ex.: Cálculo I" autoFocus style={inputStyle} />
        </Field>

        <span className="t-label tsec" style={{ display: 'block', marginBottom: 8 }}>Forma</span>
        <div style={{ display: 'flex', gap: 'var(--space-xs)', flexWrap: 'wrap', marginBottom: 'var(--space-md)' }}>
          {SHAPES.map((s) => (
            <PressableScale
              key={s}
              onClick={() => setV((st) => ({ ...st, shape: s }))}
              aria-label={`Forma ${s}`}
              style={{
                width: 44, height: 44, borderRadius: 'var(--radius-md)',
                border: '1px solid', borderColor: v.shape === s ? 'transparent' : 'var(--border)',
                background: v.shape === s ? 'var(--accent-subtle)' : 'var(--surface)',
                display: 'grid', placeItems: 'center',
                boxShadow: v.shape === s ? 'inset 0 0 0 2px var(--brand-fallback)' : 'none'
              }}
            >
              <CategoryGlyph shape={s} size={22} active={v.shape === s} />
            </PressableScale>
          ))}
        </div>

        <Field label="Instituição" style={{ marginBottom: 'var(--space-md)' }}>
          <input value={v.institution} onChange={set('institution')} placeholder="ex.: USP, FGV, Alura" style={inputStyle} />
        </Field>
        <Field label="Link do curso" style={{ marginBottom: 'var(--space-lg)' }}>
          <input value={v.url} onChange={set('url')} type="url" inputMode="url" placeholder="https://…" style={inputStyle} />
        </Field>

        {/* Classificação */}
        <MetaLabel>Classificação</MetaLabel>
        <div style={{ height: 8 }} />
        <span className="t-label tsec" style={{ display: 'block', marginBottom: 8 }}>Tipo</span>
        <div style={{ display: 'flex', gap: 'var(--space-xs)', flexWrap: 'wrap', marginBottom: 'var(--space-md)' }}>
          {COURSE_KINDS.map((k) => (
            <PressableScale
              key={k.value}
              onClick={() => setV((st) => ({ ...st, kind: st.kind === k.value ? '' : k.value }))}
              className="chip" data-active={v.kind === k.value}
            >
              {k.label}
            </PressableScale>
          ))}
        </div>
        <Field label="Professor(a)" style={{ marginBottom: 'var(--space-lg)' }}>
          <input value={v.instructor} onChange={set('instructor')} placeholder="opcional" style={inputStyle} />
        </Field>

        {/* Planejamento */}
        <MetaLabel>Planejamento</MetaLabel>
        <div style={{ height: 8 }} />
        <Field label="Carga horária (h)" style={{ marginBottom: 'var(--space-md)' }}>
          <input value={v.workload_hours} onChange={set('workload_hours')} type="number" inputMode="numeric" min={0} placeholder="ex.: 60" style={inputStyle} />
        </Field>
        <div style={{ display: 'flex', gap: 'var(--space-sm)', marginBottom: 'var(--space-md)' }}>
          <Field label="Início" style={{ flex: 1 }}>
            <input value={v.start_date} onChange={set('start_date')} type="date" style={inputStyle} />
          </Field>
          <Field label="Conclusão prevista" style={{ flex: 1 }}>
            <input value={v.end_date} onChange={set('end_date')} type="date" style={inputStyle} />
          </Field>
        </div>
        <span className="t-label tsec" style={{ display: 'block', marginBottom: 8 }}>Situação</span>
        <div style={{ display: 'flex', gap: 'var(--space-xs)', flexWrap: 'wrap', marginBottom: 'var(--space-lg)' }}>
          {COURSE_STATUSES.map((s) => (
            <PressableScale
              key={s.value}
              onClick={() => setV((st) => ({ ...st, status: s.value }))}
              className="chip" data-active={v.status === s.value}
            >
              {s.label}
            </PressableScale>
          ))}
        </div>
      </div>

      <button className="btn btn-primary btn-block" onClick={submit} disabled={!valid}>
        {editing ? 'Salvar alterações' : 'Criar curso'}
      </button>

      <style>{`
        .course-form-scroll { max-height: min(58vh, 520px); overflow-y: auto; margin: 0 -2px var(--space-md); padding: 0 2px; }
        @media (min-width: 900px) { .course-form-scroll { max-height: 60vh; } }
      `}</style>
    </Sheet>
  )
}

/** Mantém só os campos do formulário, convertendo nulls em string vazia para inputs controlados. */
function sanitize(c) {
  const keys = Object.keys(EMPTY)
  const out = {}
  for (const k of keys) out[k] = c[k] == null ? '' : c[k]
  out.shape = c.shape || 'square'
  out.status = c.status || 'ativo'
  return out
}
