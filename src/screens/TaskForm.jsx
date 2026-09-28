import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db.js'
import Sheet from '../components/Sheet.jsx'
import CategoryGlyph from '../components/CategoryGlyph.jsx'
import { MetaLabel, PressableScale, Field, inputStyle } from '../components/primitives.jsx'
import { TASK_KINDS, TASK_PRIORITIES } from '../lib/tasks.js'
import { compareDisciplines, disciplineName } from '../lib/disciplines.js'

/**
 * Formulário de tarefa (criar e editar). Sheet → no desktop vira modal centralizado.
 * Vincula a um curso (opcional), define data-limite, tipo, prioridade e observações.
 * Em edição, expõe concluir/reabrir e apagar. Distinção por FORMA/texto, nunca cor.
 */
const EMPTY = { title: '', course_id: '', discipline_id: '', kind: '', due_date: '', priority: 'media', notes: '' }

export default function TaskForm({ open, onClose, initial, defaultDate = '', defaultCourseId = '', defaultDisciplineId = '', onSubmit, onToggleDone, onDelete }) {
  const courses = useLiveQuery(() => db.courses.filter((c) => !c.archived).toArray(), [], [])
  const [v, setV] = useState(EMPTY)
  const editing = !!initial

  // Disciplinas do curso escolhido (o vínculo só faz sentido dentro de um curso).
  const disciplines = useLiveQuery(
    () => (v.course_id ? db.disciplines.where('course_id').equals(v.course_id).toArray() : Promise.resolve([])),
    [v.course_id], []
  )

  // Reidrata ao abrir (criação parte do vazio + defaults; edição parte da tarefa).
  useEffect(() => {
    if (!open) return
    if (initial) setV({ ...EMPTY, ...sanitize(initial) })
    else setV({ ...EMPTY, due_date: defaultDate || '', course_id: defaultCourseId || '', discipline_id: defaultDisciplineId || '' })
  }, [open, initial, defaultDate, defaultCourseId, defaultDisciplineId])

  const set = (k) => (e) => setV((s) => ({ ...s, [k]: e.target.value }))
  const valid = v.title.trim().length > 0

  function submit() {
    if (!valid) return
    onSubmit({
      ...v,
      title: v.title.trim(),
      course_id: v.course_id || null,
      discipline_id: (v.course_id && v.discipline_id) || null,
      kind: v.kind || null,
      due_date: v.due_date || null,
      notes: v.notes.trim() || null
    })
    onClose()
  }

  const done = initial?.status === 'done'

  return (
    <Sheet open={open} onClose={onClose} title={editing ? 'Editar tarefa' : 'Nova tarefa'}>
      <div className="task-form-scroll">
        <Field label="Título" style={{ marginBottom: 'var(--space-md)' }}>
          <input value={v.title} onChange={set('title')} placeholder="ex.: Prova de Cálculo I" autoFocus style={inputStyle} />
        </Field>

        <span className="t-label tsec" style={{ display: 'block', marginBottom: 8 }}>Curso</span>
        <div style={{ display: 'flex', gap: 'var(--space-xs)', flexWrap: 'wrap', marginBottom: 'var(--space-md)' }}>
          <PressableScale
            onClick={() => setV((st) => ({ ...st, course_id: '' }))}
            className="chip" data-active={!v.course_id}
          >
            Sem curso
          </PressableScale>
          {courses.map((c) => (
            <PressableScale
              key={c.id}
              onClick={() => setV((st) => ({ ...st, course_id: c.id, discipline_id: '' }))}
              className="chip chip-wrap" data-active={v.course_id === c.id}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              <CategoryGlyph shape={c.shape} size={15} active={v.course_id === c.id} />
              {c.name}
            </PressableScale>
          ))}
        </div>

        {v.course_id && (disciplines?.length ?? 0) > 0 && (
          <>
            <span className="t-label tsec" style={{ display: 'block', marginBottom: 8 }}>Disciplina</span>
            <div style={{ display: 'flex', gap: 'var(--space-xs)', flexWrap: 'wrap', marginBottom: 'var(--space-md)' }}>
              <PressableScale onClick={() => setV((st) => ({ ...st, discipline_id: '' }))} className="chip" data-active={!v.discipline_id}>
                Nenhuma
              </PressableScale>
              {disciplines.slice().sort(compareDisciplines).map((d) => (
                <PressableScale
                  key={d.id}
                  onClick={() => setV((st) => ({ ...st, discipline_id: d.id }))}
                  className="chip chip-wrap" data-active={v.discipline_id === d.id}
                >
                  {disciplineName(d)}
                </PressableScale>
              ))}
            </div>
          </>
        )}

        <Field label="Data de entrega" style={{ marginBottom: 'var(--space-md)' }}>
          <input value={v.due_date} onChange={set('due_date')} type="date" style={inputStyle} />
        </Field>

        <span className="t-label tsec" style={{ display: 'block', marginBottom: 8 }}>Tipo</span>
        <div style={{ display: 'flex', gap: 'var(--space-xs)', flexWrap: 'wrap', marginBottom: 'var(--space-md)' }}>
          {TASK_KINDS.map((k) => (
            <PressableScale
              key={k.value}
              onClick={() => setV((st) => ({ ...st, kind: st.kind === k.value ? '' : k.value }))}
              className="chip" data-active={v.kind === k.value}
            >
              {k.label}
            </PressableScale>
          ))}
        </div>

        <span className="t-label tsec" style={{ display: 'block', marginBottom: 8 }}>Prioridade</span>
        <div style={{ display: 'flex', gap: 'var(--space-xs)', flexWrap: 'wrap', marginBottom: 'var(--space-md)' }}>
          {TASK_PRIORITIES.map((p) => (
            <PressableScale
              key={p.value}
              onClick={() => setV((st) => ({ ...st, priority: p.value }))}
              className="chip" data-active={v.priority === p.value}
            >
              {p.label}
            </PressableScale>
          ))}
        </div>

        <Field label="Observações" style={{ marginBottom: 'var(--space-md)' }}>
          <textarea value={v.notes} onChange={set('notes')} placeholder="opcional" rows={3} style={{ ...inputStyle, resize: 'vertical' }} />
        </Field>
      </div>

      <button className="btn btn-primary btn-block" onClick={submit} disabled={!valid}>
        {editing ? 'Salvar alterações' : 'Criar tarefa'}
      </button>

      {editing && (
        <div style={{ display: 'flex', gap: 'var(--space-sm)', marginTop: 'var(--space-sm)' }}>
          <button className="btn btn-ghost" style={{ flex: 1 }} onClick={() => { onToggleDone?.(initial.id); onClose() }}>
            {done ? 'Reabrir' : 'Concluir'}
          </button>
          <button className="btn btn-ghost" style={{ flex: 1, color: 'var(--text-secondary)' }} onClick={() => { onDelete?.(initial.id); onClose() }}>
            Apagar
          </button>
        </div>
      )}

      <style>{`
        .task-form-scroll { max-height: min(58vh, 520px); overflow-y: auto; margin: 0 -2px var(--space-md); padding: 0 2px; }
        @media (min-width: 900px) { .task-form-scroll { max-height: 60vh; } }
      `}</style>
    </Sheet>
  )
}

/** Mantém só os campos do formulário, convertendo nulls em string vazia (inputs controlados). */
function sanitize(t) {
  const keys = Object.keys(EMPTY)
  const out = {}
  for (const k of keys) out[k] = t[k] == null ? '' : t[k]
  out.priority = t.priority || 'media'
  return out
}
