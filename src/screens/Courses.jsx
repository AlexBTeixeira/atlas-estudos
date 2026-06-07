import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db.js'
import { createCourse } from '../db/repo.js'
import { weeklyGoalProgress } from '../lib/gamification.js'
import { kindLabel } from '../lib/courses.js'
import { useApp } from '../state/store.jsx'
import { Screen, ScrollArea, ScreenHeader, MetaLabel, PressableScale, EmptyState } from '../components/primitives.jsx'
import CategoryGlyph from '../components/CategoryGlyph.jsx'
import Fab from '../components/Fab.jsx'
import CourseForm from './CourseForm.jsx'

export default function Courses() {
  const { openCourse } = useApp()
  const courses = useLiveQuery(() => db.courses.filter((c) => !c.archived).toArray(), [], [])
  const goals = useLiveQuery(() => weeklyGoalProgress(), [], [])
  const [formOpen, setFormOpen] = useState(false)

  return (
    <Screen>
      <ScreenHeader kicker="Seu atlas" title="Cursos" />
      <ScrollArea>
        {(courses?.length ?? 0) === 0 ? (
          <EmptyState glyph={<CategoryGlyph shape="square" size={34} />}>
            Seu atlas de estudos está em branco. Crie o primeiro curso.
          </EmptyState>
        ) : (
          <div className="grid-auto">
            {courses.map((c, idx) => {
              const gs = (goals || []).filter((g) => g.course === c.name)
              const met = gs.filter((g) => g.met).length
              const sub = [c.institution, kindLabel(c.kind)].filter(Boolean).join(' · ')
              return (
                <PressableScale
                  as="div"
                  key={c.id}
                  onClick={() => openCourse(c.id)}
                  className="card interactive rise"
                  style={{ padding: 'var(--space-md)', display: 'flex', alignItems: 'center', gap: 'var(--space-md)', animationDelay: `${idx * 30}ms` }}
                >
                  <div style={{ width: 44, height: 44, borderRadius: 'var(--radius-md)', background: 'var(--accent-subtle)', display: 'grid', placeItems: 'center', flexShrink: 0 }}>
                    <CategoryGlyph shape={c.shape} size={24} />
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="t-cardTitle" style={{ overflowWrap: 'anywhere' }}>{c.name}</div>
                    <MetaLabel>{sub || (gs.length ? `${met}/${gs.length} metas` : 'sem metas')}</MetaLabel>
                  </div>
                  <span className="tter" style={{ fontSize: 20, flexShrink: 0 }}>›</span>
                </PressableScale>
              )
            })}
          </div>
        )}
      </ScrollArea>

      <Fab label="Novo curso" onClick={() => setFormOpen(true)} />

      <CourseForm
        open={formOpen}
        onClose={() => setFormOpen(false)}
        initial={null}
        onSubmit={(values) => createCourse(values)}
      />
    </Screen>
  )
}
