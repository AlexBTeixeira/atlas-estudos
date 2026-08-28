import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db.js'
import { saveNote } from '../db/repo.js'
import { relativeFromNow, localDayKey, dayDiff } from '../lib/time.js'
import { parseTags, wordCount, normalizeKey } from '../lib/graph.js'
import { useApp } from '../state/store.jsx'
import { Screen, ScrollArea, ScreenHeader, MetaLabel, PressableScale, EmptyState } from '../components/primitives.jsx'
import CategoryGlyph from '../components/CategoryGlyph.jsx'
import NotesViewToggle from '../components/NotesViewToggle.jsx'
import Fab from '../components/Fab.jsx'

const SORTS = [
  { key: 'recent', label: 'Recentes' },
  { key: 'title', label: 'A–Z' },
  { key: 'course', label: 'Curso' }
]

export default function Notes() {
  const { openNote } = useApp()
  const notes = useLiveQuery(() => db.notes.orderBy('updated_at').reverse().toArray(), [], [])
  const courses = useLiveQuery(() => db.courses.toArray(), [], [])
  const courseById = useMemo(() => new Map((courses || []).map((c) => [c.id, c])), [courses])

  const [q, setQ] = useState('')
  const [courseFilter, setCourseFilter] = useState(null) // course_id | 'sem-curso' | null
  const [sort, setSort] = useState('recent')
  const [onlyEnriched, setOnlyEnriched] = useState(false)

  // Só mostra filtros de curso que de fato têm notas.
  const courseChips = useMemo(() => {
    const ids = new Set((notes || []).map((n) => n.course_id).filter(Boolean))
    return (courses || []).filter((c) => ids.has(c.id))
  }, [notes, courses])
  const hasLoose = (notes || []).some((n) => !n.course_id)

  const filtered = useMemo(() => {
    const term = normalizeKey(q)
    const list = (notes || []).filter((n) => {
      if (courseFilter === 'sem-curso' && n.course_id) return false
      if (courseFilter && courseFilter !== 'sem-curso' && n.course_id !== courseFilter) return false
      if (onlyEnriched && !n.enriched_text) return false
      if (!term) return true
      return normalizeKey(n.title).includes(term)
        || normalizeKey(n.original_text).includes(term)
        || normalizeKey(n.enriched_text).includes(term)
        || parseTags(n.tags).some((t) => normalizeKey(t).includes(term)) // curadoria por IA
    })

    if (sort === 'title') {
      return [...list].sort((a, b) => (a.title || '').localeCompare(b.title || '', 'pt-BR'))
    }
    if (sort === 'course') {
      return [...list].sort((a, b) => {
        const ca = courseById.get(a.course_id)?.name || 'zzz'
        const cb = courseById.get(b.course_id)?.name || 'zzz'
        return ca.localeCompare(cb, 'pt-BR') || (b.updated_at || '').localeCompare(a.updated_at || '')
      })
    }
    return list // já vem por updated_at desc do Dexie
  }, [notes, q, courseFilter, onlyEnriched, sort, courseById])

  // Seções: por período (Recentes) ou por curso. Em A–Z, lista corrida.
  const sections = useMemo(() => {
    if (sort === 'title') return [{ key: 'all', label: null, items: filtered }]
    const map = new Map()
    for (const n of filtered) {
      const key = sort === 'course'
        ? (courseById.get(n.course_id)?.name || 'Sem curso')
        : periodLabel(n.updated_at)
      if (!map.has(key)) map.set(key, [])
      map.get(key).push(n)
    }
    return [...map].map(([label, items]) => ({ key: label, label, items }))
  }, [filtered, sort, courseById])

  async function newNote() {
    const n = await saveNote({ title: 'Sem título', original_text: '' })
    openNote(n.id)
  }

  const total = notes?.length ?? 0
  const hasNotes = total > 0
  const filtering = !!q || !!courseFilter || onlyEnriched

  return (
    <Screen>
      <ScreenHeader
        kicker={hasNotes ? `${total} ${total === 1 ? 'anotação' : 'anotações'}` : 'Histórico'}
        title="Notas"
        right={<NotesViewToggle view="notes" />}
      />
      <ScrollArea>
        {hasNotes && (
          <div className="notes-toolbar">
            <div className="field-search">
              <SearchIcon />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Buscar por título, conteúdo ou tag"
                aria-label="Buscar notas"
              />
              {q && <PressableScale onClick={() => setQ('')} aria-label="Limpar busca" className="field-search-clear">×</PressableScale>}
            </div>

            <div className="notes-filters">
              <PressableScale onClick={() => setCourseFilter(null)} className="chip" data-active={courseFilter === null}>Todas</PressableScale>
              {courseChips.map((c) => (
                <PressableScale key={c.id} onClick={() => setCourseFilter(c.id)} className="chip chip-wrap" data-active={courseFilter === c.id}>
                  <CategoryGlyph shape={c.shape} size={16} active={courseFilter === c.id} /> {c.name}
                </PressableScale>
              ))}
              {hasLoose && (
                <PressableScale onClick={() => setCourseFilter('sem-curso')} className="chip" data-active={courseFilter === 'sem-curso'}>Sem curso</PressableScale>
              )}
            </div>

            <div className="notes-sort">
              <div className="seg">
                {SORTS.map((s) => (
                  <PressableScale key={s.key} onClick={() => setSort(s.key)} className="seg-item" data-on={sort === s.key || undefined}>
                    <span className="t-microLabel uppercase">{s.label}</span>
                  </PressableScale>
                ))}
              </div>
              <PressableScale onClick={() => setOnlyEnriched((v) => !v)} className="chip" data-active={onlyEnriched} style={{ padding: '6px 12px', fontSize: 13 }}>
                Só enriquecidas
              </PressableScale>
            </div>

            {filtering && (
              <MetaLabel>
                {filtered.length} {filtered.length === 1 ? 'resultado' : 'resultados'} de {total}
              </MetaLabel>
            )}
          </div>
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
          sections.map((sec) => (
            <section key={sec.key} style={{ marginBottom: 'var(--space-lg)' }}>
              {sec.label && (
                <div className="notes-section-head">
                  <MetaLabel>{sec.label}</MetaLabel>
                  <span className="notes-section-rule" />
                  <MetaLabel>{sec.items.length}</MetaLabel>
                </div>
              )}
              <div className="notes-grid">
                {sec.items.map((n, idx) => (
                  <NoteCard
                    key={n.id}
                    note={n}
                    course={courseById.get(n.course_id)}
                    onClick={() => openNote(n.id)}
                    delay={Math.min(idx, 12) * 26}
                  />
                ))}
              </div>
            </section>
          ))
        )}
      </ScrollArea>
      <Fab label="Nova nota" onClick={newNote} />
    </Screen>
  )
}

/* ------------------------------------------------------------------ */

/** Cartão da nota: curso · selos → título → trecho → meta + tags. */
function NoteCard({ note, course, onClick, delay }) {
  const tags = parseTags(note.tags)
  const preview = snippet(note)
  const words = wordCount(note.original_text)
  const untitled = !note.title || note.title === 'Sem título'

  return (
    <PressableScale
      as="article"
      onClick={onClick}
      className="card interactive rise note-card"
      style={{ animationDelay: `${delay}ms` }}
    >
      <header className="note-card-top">
        <span className="note-card-course">
          <CategoryGlyph shape={course?.shape || 'dot'} size={15} />
          <span className="t-microLabel uppercase clamp-1">{course?.name || 'Sem curso'}</span>
        </span>
        <span className="note-card-badges">
          {note.enriched_text && <span className="badge" title="Enriquecida com IA">IA</span>}
          {note.notion_url && <span className="badge" title="Exportada pro Notion">NOTION</span>}
        </span>
      </header>

      <h3 className={`t-cardTitle clamp-2 note-card-title${untitled ? ' is-untitled' : ''}`}>
        {untitled ? 'Sem título' : note.title}
      </h3>

      {preview && <p className="t-body tsec clamp-2 note-card-snippet">{preview}</p>}

      <footer className="note-card-foot">
        <MetaLabel>{relativeFromNow(note.updated_at)}{words ? ` · ${words} PALAVRAS` : ''}</MetaLabel>
        {tags.length > 0 && (
          <span className="note-card-tags">
            {tags.slice(0, 3).map((t) => <span key={t} className="tag-pill">{t}</span>)}
            {tags.length > 3 && <span className="tag-pill is-more">+{tags.length - 3}</span>}
          </span>
        )}
      </footer>
    </PressableScale>
  )
}

function SearchIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <circle cx="11" cy="11" r="7" /><path d="M20 20l-3.6-3.6" />
    </svg>
  )
}

/** Primeiras linhas úteis da nota, sem markdown/imagens/título repetido. */
function snippet(note) {
  const raw = note.original_text || note.enriched_text || ''
  const clean = raw
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')     // imagens (inclui placeholders {{IMG_…}})
    .replace(/```[\s\S]*?```/g, ' ')            // blocos de código
    .replace(/\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g, '$1') // [[links]] → só o título
    .replace(/^#{1,6}\s+/gm, '')                // cabeçalhos
    .replace(/[*_`>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  const title = (note.title || '').trim()
  const withoutTitle = title && clean.toLowerCase().startsWith(title.toLowerCase())
    ? clean.slice(title.length).trim()
    : clean
  return withoutTitle.slice(0, 180)
}

/** Rótulo de período para agrupar a lista "Recentes". */
function periodLabel(iso) {
  if (!iso) return 'Sem data'
  const diff = dayDiff(localDayKey(new Date(iso)), localDayKey())
  if (diff <= 0) return 'Hoje'
  if (diff === 1) return 'Ontem'
  if (diff <= 7) return 'Últimos 7 dias'
  if (diff <= 30) return 'Últimos 30 dias'
  if (diff <= 365) return 'Este ano'
  return 'Mais antigas'
}
