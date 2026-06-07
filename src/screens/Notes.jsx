import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db.js'
import { saveNote } from '../db/repo.js'
import { relativeFromNow } from '../lib/time.js'
import { useApp } from '../state/store.jsx'
import { Screen, ScrollArea, ScreenHeader, MetaLabel, PressableScale, EmptyState, inputStyle } from '../components/primitives.jsx'
import CategoryGlyph from '../components/CategoryGlyph.jsx'
import Fab from '../components/Fab.jsx'

export default function Notes() {
  const { openNote } = useApp()
  const notes = useLiveQuery(() => db.notes.orderBy('updated_at').reverse().toArray(), [], [])
  const courses = useLiveQuery(() => db.courses.toArray(), [], [])
  const courseById = Object.fromEntries((courses || []).map((c) => [c.id, c]))

  const [q, setQ] = useState('')
  const [courseFilter, setCourseFilter] = useState(null) // course_id | null

  // Só mostra filtros de curso que de fato têm notas.
  const courseChips = useMemo(() => {
    const ids = new Set((notes || []).map((n) => n.course_id).filter(Boolean))
    return (courses || []).filter((c) => ids.has(c.id))
  }, [notes, courses])

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase()
    return (notes || []).filter((n) => {
      if (courseFilter && n.course_id !== courseFilter) return false
      if (!term) return true
      return (n.title || '').toLowerCase().includes(term)
        || (n.original_text || '').toLowerCase().includes(term)
        || (n.tags || '').toLowerCase().includes(term) // busca por tags da curadoria por IA
    })
  }, [notes, q, courseFilter])

  async function newNote() {
    const n = await saveNote({ title: 'Sem título', original_text: '' })
    openNote(n.id)
  }

  const hasNotes = (notes?.length ?? 0) > 0

  return (
    <Screen>
      <ScreenHeader kicker="Histórico" title="Notas" />
      <ScrollArea>
        {hasNotes && (
          <>
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Buscar por título ou conteúdo"
              style={{ ...inputStyle, marginBottom: 'var(--space-sm)' }}
            />
            {courseChips.length > 0 && (
              <div style={{ display: 'flex', gap: 'var(--space-xs)', flexWrap: 'wrap', marginBottom: 'var(--space-lg)' }}>
                <PressableScale onClick={() => setCourseFilter(null)} className="chip" data-active={courseFilter === null}>Todas</PressableScale>
                {courseChips.map((c) => (
                  <PressableScale key={c.id} onClick={() => setCourseFilter(c.id)} className="chip chip-wrap" data-active={courseFilter === c.id}>
                    <CategoryGlyph shape={c.shape} size={16} active={courseFilter === c.id} /> {c.name}
                  </PressableScale>
                ))}
              </div>
            )}
          </>
        )}

        {!hasNotes ? (
          <EmptyState glyph={<CategoryGlyph shape="leaf" size={34} />}>
            Nenhuma anotação ainda — comece pela próxima aula.
          </EmptyState>
        ) : filtered.length === 0 ? (
          <EmptyState glyph={<CategoryGlyph shape="circle" size={32} />}>
            Nada encontrado com esse filtro.
          </EmptyState>
        ) : (
          <div className="grid-auto">
            {filtered.map((n, idx) => {
              const c = courseById[n.course_id]
              return (
                <PressableScale as="div" key={n.id} onClick={() => openNote(n.id)} className="card interactive rise" style={{ padding: 'var(--space-md)', animationDelay: `${idx * 30}ms` }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                    <MetaLabel>{relativeFromNow(n.updated_at)}</MetaLabel>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                      {n.enriched_text && <MetaLabel color="var(--brand-fallback)">IA</MetaLabel>}
                      {n.notion_url && <MetaLabel color="var(--brand-fallback)">NOTION</MetaLabel>}
                      {c && <CategoryGlyph shape={c.shape} size={16} />}
                    </div>
                  </div>
                  <div className="t-cardTitle" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{n.title || 'Sem título'}</div>
                </PressableScale>
              )
            })}
          </div>
        )}
      </ScrollArea>
      <Fab label="Nova nota" onClick={newNote} />
    </Screen>
  )
}
