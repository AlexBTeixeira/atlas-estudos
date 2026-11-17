import { useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db.js'
import { createTask, updateTask, toggleTaskDone, deleteTask, pullFromServer } from '../db/repo.js'
import { api } from '../api/client.js'
import { useApp } from '../state/store.jsx'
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
      <ScreenHeader kicker="Datas e entregas" title="Agenda" right={<PortalDatesButton />} />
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

/** Tarefa importada do portal (prazo de avaliação): o id é determinístico. */
const isPortalTask = (t) => String(t?.id || '').startsWith('portal-')

const POLL_MS = 4000
const MAX_WAIT_MS = 4 * 60 * 1000

/**
 * "Atualizar do portal": põe uma tarefa "Datas" (kind `agenda`) na fila para
 * cada faculdade ligada a um curso. O agente lê o quadro "Avaliações" do
 * cronograma e o Worker grava os prazos como tarefas (id `portal-…`, sem
 * duplicar, sem desfazer o "concluída"). Aqui só se espera a fila esvaziar e
 * se desce o resultado — a Agenda redesenha sozinha pelo useLiveQuery.
 */
function PortalDatesButton() {
  const { notify } = useApp()
  const [busy, setBusy] = useState(false)
  const alive = useRef(true)
  useEffect(() => () => { alive.current = false }, [])

  async function run() {
    if (busy) return
    setBusy(true)
    try {
      const cfg = await api.portal.getConfig()
      const profiles = Object.keys(cfg || {}).filter((p) => cfg[p])
      if (!profiles.length) { notify('Nenhuma faculdade ligada a um curso (Mais → Portal).'); return }
      const ids = []
      for (const profile of profiles) {
        try {
          const j = await api.portal.createJob({ kind: 'agenda', profile })
          if (j?.id) ids.push(j.id)
        } catch (e) {
          if (e?.status !== 409) throw e // 409 = já há uma igual na fila: só esperar
        }
      }
      notify('Lendo os prazos no portal…')
      const t0 = Date.now()
      let finished = []
      while (alive.current && Date.now() - t0 < MAX_WAIT_MS) {
        await new Promise((r) => setTimeout(r, POLL_MS))
        const o = await api.portal.overview()
        const active = (o.active || []).filter((j) => j.kind === 'agenda')
        if (!active.length) { finished = (o.recent || []).filter((j) => j.kind === 'agenda' && (!ids.length || ids.includes(j.id))); break }
      }
      if (!alive.current) return
      if (Date.now() - t0 >= MAX_WAIT_MS) { notify('O agente ainda não pegou a tarefa. Os prazos entram assim que ele rodar.'); return }
      await pullFromServer()
      const failed = finished.filter((j) => j.status !== 'concluida')
      const sum = finished.reduce((acc, j) => {
        const r = j.progress?.resumo || {}
        return { criadas: acc.criadas + (r.criadas || 0), atualizadas: acc.atualizadas + (r.atualizadas || 0) }
      }, { criadas: 0, atualizadas: 0 })
      notify(failed.length
        ? `Não deu para ler ${failed.map((j) => j.profile.toUpperCase()).join(' e ')}: ${failed[0].error || 'erro no agente'}`
        : sum.criadas || sum.atualizadas
          ? `Prazos do portal: ${sum.criadas} novo(s), ${sum.atualizadas} alterado(s).`
          : 'Prazos do portal conferidos: nada mudou.')
    } catch (e) {
      notify(e?.detail || e?.message || 'Não foi possível atualizar os prazos.')
    } finally {
      if (alive.current) setBusy(false)
    }
  }

  return (
    <PressableScale onClick={run} className="chip" disabled={busy} title="Lê os prazos de avaliação no portal das faculdades">
      {busy ? 'Atualizando…' : 'Atualizar do portal'}
    </PressableScale>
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
  const sub = [course?.name, taskKindLabel(task.kind), isPortalTask(task) ? 'Portal' : '', task.priority === 'alta' && !done ? 'Prioridade alta' : '']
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
