import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db.js'
import { createTask, updateTask, toggleTaskDone, deleteTask } from '../db/repo.js'
import { localDayKey } from '../lib/time.js'
import {
  dueBucket, dueMetaLabel, compareTasks, formatDayHeading, taskKindLabel, taskPriorityLabel
} from '../lib/tasks.js'
import { Screen, ScrollArea, ScreenHeader, MetaLabel, PressableScale, EmptyState } from '../components/primitives.jsx'
import CategoryGlyph from '../components/CategoryGlyph.jsx'
import MonthCalendar from '../components/MonthCalendar.jsx'
import Fab from '../components/Fab.jsx'
import TaskForm from './TaskForm.jsx'

/** {y, m(1-12)} do dia 'YYYY-MM-DD'. */
function monthOfKey(key) {
  const [y, m] = key.split('-').map(Number)
  return { y, m }
}

export default function Calendar() {
  const todayKey = localDayKey()
  const tasks = useLiveQuery(() => db.tasks.toArray(), [], [])
  const courses = useLiveQuery(() => db.courses.toArray(), [], [])
  const courseById = useMemo(() => Object.fromEntries((courses || []).map((c) => [c.id, c])), [courses])

  const [month, setMonth] = useState(() => monthOfKey(todayKey))
  const [selectedDay, setSelectedDay] = useState(null)
  const [showDone, setShowDone] = useState(false)
  const [form, setForm] = useState(null) // { editing: task|null, date: 'YYYY-MM-DD' }

  // Índice dia → tarefas (para os marcadores do calendário).
  const tasksByDay = useMemo(() => {
    const map = new Map()
    for (const t of tasks) {
      if (!t.due_date) continue
      if (!map.has(t.due_date)) map.set(t.due_date, [])
      map.get(t.due_date).push(t)
    }
    return map
  }, [tasks])

  const pending = useMemo(() => tasks.filter((t) => t.status !== 'done').sort(compareTasks), [tasks])
  const done = useMemo(
    () => tasks.filter((t) => t.status === 'done').sort((a, b) => (b.completed_at || '').localeCompare(a.completed_at || '')),
    [tasks]
  )

  function shiftMonth(delta) {
    setMonth((mm) => {
      const idx = mm.y * 12 + (mm.m - 1) + delta
      return { y: Math.floor(idx / 12), m: (idx % 12) + 1 }
    })
  }
  function goToday() { setMonth(monthOfKey(todayKey)); setSelectedDay(todayKey) }

  function openNew() { setForm({ editing: null, date: selectedDay || '' }) }
  function openEdit(task) { setForm({ editing: task, date: '' }) }
  function closeForm() { setForm(null) }

  // Grupos da lista (modo "próximas"): só pendentes.
  const groups = useMemo(() => {
    const g = { overdue: [], today: [], soon: [], later: [], none: [] }
    for (const t of pending) g[dueBucket(t.due_date, todayKey)].push(t)
    return g
  }, [pending, todayKey])

  const selectedTasks = selectedDay
    ? tasks.filter((t) => t.due_date === selectedDay).sort(compareTasks)
    : null

  const rowProps = { courseById, todayKey, onToggle: toggleTaskDone, onOpen: openEdit }

  return (
    <Screen>
      <ScreenHeader kicker="Datas e entregas" title="Agenda" />
      <ScrollArea>
        <div className="agenda-grid">
          <div style={{ gridArea: 'cal' }}>
            <MonthCalendar
              month={month}
              tasksByDay={tasksByDay}
              selectedDay={selectedDay}
              todayKey={todayKey}
              onSelectDay={setSelectedDay}
              onPrev={() => shiftMonth(-1)}
              onNext={() => shiftMonth(1)}
              onToday={goToday}
            />
          </div>

          <div style={{ gridArea: 'list', display: 'flex', flexDirection: 'column', gap: 'var(--space-lg)' }}>
            {selectedDay ? (
              <section>
                <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 'var(--space-sm)' }}>
                  <h2 className="t-sectionTitle" style={{ margin: 0, textTransform: 'capitalize' }}>{formatDayHeading(selectedDay)}</h2>
                  <PressableScale onClick={() => setSelectedDay(null)} className="chip">Ver próximas</PressableScale>
                </div>
                {selectedTasks.length === 0 ? (
                  <EmptyState glyph={<CategoryGlyph shape="circle" size={30} />}>
                    Nada neste dia. Toque em “Nova tarefa” para adicionar.
                  </EmptyState>
                ) : (
                  <TaskGroup tasks={selectedTasks} {...rowProps} />
                )}
              </section>
            ) : (
              <>
                {pending.length === 0 && (
                  <EmptyState glyph={<CategoryGlyph shape="diamond" size={32} />}>
                    Sem tarefas pendentes. Crie uma para acompanhar provas e entregas.
                  </EmptyState>
                )}
                <Group title="Atrasadas" tasks={groups.overdue} {...rowProps} />
                <Group title="Hoje" tasks={groups.today} {...rowProps} />
                <Group title="Próximos 5 dias" tasks={groups.soon} {...rowProps} />
                <Group title="Depois" tasks={groups.later} {...rowProps} />
                <Group title="Sem data" tasks={groups.none} {...rowProps} />
              </>
            )}

            {done.length > 0 && (
              <section>
                <PressableScale onClick={() => setShowDone((s) => !s)} className="chip" style={{ marginBottom: showDone ? 'var(--space-sm)' : 0 }}>
                  {showDone ? 'Ocultar concluídas' : `Mostrar concluídas (${done.length})`}
                </PressableScale>
                {showDone && <TaskGroup tasks={done} {...rowProps} />}
              </section>
            )}
          </div>
        </div>
      </ScrollArea>

      <Fab label="Nova tarefa" onClick={openNew} />

      <TaskForm
        open={!!form}
        onClose={closeForm}
        initial={form?.editing || null}
        defaultDate={form?.date || ''}
        onSubmit={(values) => (form?.editing ? updateTask(form.editing.id, values) : createTask(values))}
        onToggleDone={toggleTaskDone}
        onDelete={deleteTask}
      />
    </Screen>
  )
}

/** Grupo nomeado (omitido quando vazio). */
function Group({ title, tasks, ...rowProps }) {
  if (!tasks.length) return null
  return (
    <section>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 'var(--space-sm)' }}>
        <h2 className="t-sectionTitle" style={{ margin: 0 }}>{title}</h2>
        <MetaLabel>{tasks.length}</MetaLabel>
      </div>
      <TaskGroup tasks={tasks} {...rowProps} />
    </section>
  )
}

function TaskGroup({ tasks, ...rowProps }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-xs)' }}>
      {tasks.map((t) => <TaskRow key={t.id} task={t} {...rowProps} />)}
    </div>
  )
}

/** Linha de tarefa: check (toggle), título + curso/tipo, meta de vencimento. Clique abre edição. */
function TaskRow({ task, courseById, todayKey, onToggle, onOpen }) {
  const course = task.course_id ? courseById[task.course_id] : null
  const done = task.status === 'done'
  const bucket = dueBucket(task.due_date, todayKey)
  const sub = [course?.name, taskKindLabel(task.kind), task.priority === 'alta' && !done ? 'Prioridade alta' : '']
    .filter(Boolean).join(' · ')

  return (
    <div className="card interactive" style={{ padding: 'var(--space-sm) var(--space-md)', display: 'flex', alignItems: 'center', gap: 'var(--space-md)' }}>
      <PressableScale
        onClick={() => onToggle(task.id)}
        aria-label={done ? 'Reabrir tarefa' : 'Concluir tarefa'}
        className="task-check" data-done={done || undefined}
      >
        {done && (
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4 12l5 5L20 6" />
          </svg>
        )}
      </PressableScale>

      <PressableScale as="div" onClick={() => onOpen(task)} style={{ flex: 1, minWidth: 0, background: 'none', border: 'none', textAlign: 'left' }}>
        <div className="t-bodyEmphasis" style={{ overflowWrap: 'anywhere', textDecoration: done ? 'line-through' : 'none', opacity: done ? 0.6 : 1, display: 'flex', alignItems: 'center', gap: 7 }}>
          {course && <CategoryGlyph shape={course.shape} size={15} />}
          <span style={{ minWidth: 0 }}>{task.title}</span>
        </div>
        {sub && <MetaLabel>{sub}</MetaLabel>}
      </PressableScale>

      <span
        className="t-meta tter"
        style={{ flexShrink: 0, color: !done && (bucket === 'overdue' || bucket === 'today') ? 'var(--text)' : 'var(--text-tertiary)', fontWeight: !done && bucket === 'overdue' ? 600 : 400 }}
      >
        {dueMetaLabel(task.due_date, todayKey)}
      </span>
    </div>
  )
}
