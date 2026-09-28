import { useState, useEffect } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db.js'
import { createGoal, deleteGoal, updateGoal, archiveCourse, updateCourse, createTask, updateTask, toggleTaskDone, deleteTask } from '../db/repo.js'
import { weeklyGoalProgress } from '../lib/gamification.js'
import { saveDiscipline, localPortalConfig } from '../db/discipline-repo.js'
import { compareDisciplines, disciplineName, lessonStats, profileLabel } from '../lib/disciplines.js'
import PortalPanel from '../components/PortalPanel.jsx'
import { formatDuration, relativeFromNow } from '../lib/time.js'
import { kindLabel, statusLabel, normalizeUrl, COURSE_STATUSES } from '../lib/courses.js'
import { dueMetaLabel, compareTasks, taskKindLabel } from '../lib/tasks.js'
import { useApp } from '../state/store.jsx'
import { MetaLabel, PressableScale, inputStyle } from '../components/primitives.jsx'
import CategoryGlyph from '../components/CategoryGlyph.jsx'
import ProgressRing from '../components/ProgressRing.jsx'
import Sheet from '../components/Sheet.jsx'
import CourseForm from './CourseForm.jsx'
import DisciplineForm from './DisciplineForm.jsx'
import TaskForm from './TaskForm.jsx'
import Overlay from '../components/Overlay.jsx'

export default function CourseDetail({ id, onClose }) {
  const { openNote, goSession, openDiscipline, notify } = useApp()
  const course = useLiveQuery(() => db.courses.get(id), [id])
  // Perfil do portal (fia/pucrs) a que ESTE curso corresponde — habilita o
  // painel de "curso inteiro". Vem do mapa Configurações → Portal.
  const [portalProfile, setPortalProfile] = useState(null)
  useEffect(() => {
    localPortalConfig().then((cfg) => setPortalProfile(cfg?.fia === id ? 'fia' : cfg?.pucrs === id ? 'pucrs' : null))
  }, [id])
  const goals = useLiveQuery(() => db.goals.where('course_id').equals(id).toArray(), [id], [])
  const progress = useLiveQuery(() => weeklyGoalProgress(), [], [])
  const sessions = useLiveQuery(
    () => db.study_sessions.where('course_id').equals(id).reverse().sortBy('started_at'),
    [id], []
  )
  const notes = useLiveQuery(
    () => db.notes.where('course_id').equals(id).reverse().sortBy('updated_at'),
    [id], []
  )
  const tasks = useLiveQuery(() => db.tasks.where('course_id').equals(id).toArray(), [id], [])
  const disciplines = useLiveQuery(() => db.disciplines.where('course_id').equals(id).toArray(), [id], [])
  const allLessons = useLiveQuery(() => db.disciplines.where('course_id').equals(id).toArray().then(async (ds) => {
    const map = {}
    for (const d of ds) map[d.id] = await db.discipline_lessons.where('discipline_id').equals(d.id).toArray()
    return map
  }), [id], {})
  const disciplineNotes = useLiveQuery(async () => {
    const rows = await db.notes.where('course_id').equals(id).toArray()
    const byDisc = {}
    for (const n of rows) if (n.discipline_id) byDisc[n.discipline_id] = (byDisc[n.discipline_id] || 0) + 1
    return byDisc
  }, [id], {})

  const [sheet, setSheet] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [taskFormOpen, setTaskFormOpen] = useState(false)
  const [discFormOpen, setDiscFormOpen] = useState(false)
  const [editingTask, setEditingTask] = useState(null)
  const [editingGoal, setEditingGoal] = useState(null) // meta em edição (null = nova)
  const [kind, setKind] = useState('minutes_per_week')
  const [target, setTarget] = useState('')

  if (!course) return null
  const progByGoal = Object.fromEntries((progress || []).map((p) => [p.goal_id, p]))

  function openNewGoal() {
    setEditingGoal(null); setKind('minutes_per_week'); setTarget(''); setSheet(true)
  }
  function openEditGoal(g) {
    setEditingGoal(g); setKind(g.kind); setTarget(String(g.target)); setSheet(true)
  }

  // Progresso de carga horária: horas focadas (sessões concluídas) vs. carga prevista.
  const focusedSeconds = (sessions || []).filter((s) => s.status === 'completed').reduce((a, s) => a + (s.focus_seconds || 0), 0)
  const focusedHours = focusedSeconds / 3600
  const workload = Number(course.workload_hours) || 0
  const workloadRatio = workload > 0 ? Math.min(1, focusedHours / workload) : 0

  const metaBits = [course.institution, kindLabel(course.kind), course.instructor].filter(Boolean)
  const url = normalizeUrl(course.url)

  async function saveGoal() {
    const n = parseInt(target, 10)
    if (!n || n <= 0) return
    if (editingGoal) await updateGoal(editingGoal.id, { kind, target: n })
    else await createGoal({ course_id: id, kind, target: n })
    setTarget(''); setSheet(false); setEditingGoal(null)
  }
  async function toggleGoalActive() {
    if (!editingGoal) return
    await updateGoal(editingGoal.id, { active: editingGoal.active ? 0 : 1 })
    setSheet(false); setEditingGoal(null)
  }
  async function removeGoal() {
    if (!editingGoal) return
    await deleteGoal(editingGoal.id)
    setSheet(false); setEditingGoal(null)
  }

  return (
    <Overlay
      onClose={onClose}
      title={course.name}
      kicker={statusLabel(course.status) ? statusLabel(course.status).toUpperCase() : undefined}
      icon={<CategoryGlyph shape={course.shape} size={26} />}
      actions={
        <PressableScale onClick={() => setEditOpen(true)} className="chip" style={{ flexShrink: 0 }}>Editar</PressableScale>
      }
    >
      {/* Cabeçalho de metadados do curso */}
      {(metaBits.length > 0 || url || workload > 0) && (
        <div className="card" style={{ padding: 'var(--space-md)', marginBottom: 'var(--space-lg)', display: 'flex', alignItems: 'center', gap: 'var(--space-md)' }}>
          {workload > 0 && (
            <ProgressRing ratio={workloadRatio} size={56} stroke={5}>
              <CategoryGlyph shape={course.shape} size={18} active={workloadRatio >= 1} />
            </ProgressRing>
          )}
          <div style={{ flex: 1, minWidth: 0 }}>
            {metaBits.length > 0 && (
              <div className="t-bodyEmphasis" style={{ marginBottom: 4, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {metaBits.join(' · ')}
              </div>
            )}
            {workload > 0 && <MetaLabel>{focusedHours.toFixed(1)}H DE {workload}H FOCADAS</MetaLabel>}
            {url && (
              <div style={{ marginTop: metaBits.length || workload > 0 ? 6 : 0 }}>
                <a href={url} target="_blank" rel="noreferrer" className="t-meta uppercase" style={{ color: 'var(--brand-fallback)', textDecoration: 'none', wordBreak: 'break-all' }}>
                  Abrir curso ↗
                </a>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Situação do curso (troca rápida) */}
      <MetaLabel>Situação</MetaLabel>
      <div style={{ display: 'flex', gap: 'var(--space-xs)', flexWrap: 'wrap', margin: '8px 0 var(--space-lg)' }}>
        {COURSE_STATUSES.map((s) => (
          <PressableScale
            key={s.value}
            onClick={() => updateCourse(id, { status: s.value })}
            className="chip" data-active={(course.status || 'ativo') === s.value}
          >
            {s.label}
          </PressableScale>
        ))}
      </div>

      {/* Portal do curso inteiro: atualizar progresso / buscar arquivos de todas
          as disciplinas de uma vez (o assistir fica por disciplina). */}
      {portalProfile && (
        <PortalPanel
          profile={portalProfile}
          title={`Portal — curso inteiro (${profileLabel(portalProfile)})`}
          notify={notify}
        />
      )}

      {/* Disciplinas do programa */}
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
        <h2 className="t-sectionTitle" style={{ margin: '0 0 var(--space-sm)' }}>Disciplinas</h2>
        <PressableScale onClick={() => setDiscFormOpen(true)} className="chip">+ Disciplina</PressableScale>
      </div>
      {(disciplines?.length ?? 0) === 0 ? (
        <p className="t-body tsec" style={{ marginBottom: 'var(--space-lg)' }}>Nenhuma disciplina neste programa.</p>
      ) : (
        <div className="disc-grid" style={{ marginBottom: 'var(--space-lg)' }}>
          {disciplines.slice().sort(compareDisciplines).map((d) => {
            const st = lessonStats(allLessons?.[d.id] || [])
            const nCount = disciplineNotes?.[d.id] || 0
            return (
              <PressableScale as="div" key={d.id} onClick={() => openDiscipline(d.id)} className="card interactive card-pad disc-card">
                {d.number != null && <span className="disc-num">DISCIPLINA {String(d.number).padStart(2, '0')}</span>}
                <div className="t-bodyEmphasis" style={{ overflowWrap: 'anywhere' }}>{d.title}</div>
                <div className="disc-flags">
                  <span className="disc-flag" data-on={nCount ? '' : undefined}>{nCount ? `${nCount} nota${nCount > 1 ? 's' : ''}` : 'sem nota'}</span>
                  {st.videos > 0 && <span className="disc-flag" data-on={st.ratio >= 0.75 ? '' : undefined}>{Math.round(st.ratio * 100)}% vídeo</span>}
                </div>
                {st.videos > 0 && <div className="meter" data-met={st.ratio >= 0.75 ? '' : undefined}><span style={{ width: `${Math.round(st.ratio * 100)}%` }} /></div>}
              </PressableScale>
            )
          })}
        </div>
      )}

      {/* Metas */}
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
        <h2 className="t-sectionTitle" style={{ margin: '0 0 var(--space-sm)' }}>Metas</h2>
        <PressableScale onClick={openNewGoal} className="chip">+ Meta</PressableScale>
      </div>
      {(goals?.length ?? 0) === 0 ? (
        <p className="t-body tsec">Nenhuma meta neste curso.</p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-sm)', marginBottom: 'var(--space-lg)' }}>
          {goals.map((g) => {
            const p = progByGoal[g.id]
            const paused = !g.active
            return (
              <PressableScale
                as="div" key={g.id} onClick={() => openEditGoal(g)}
                className="card interactive" style={{ padding: 'var(--space-md)', display: 'flex', alignItems: 'center', gap: 'var(--space-md)', opacity: paused ? 0.6 : 1 }}
              >
                <ProgressRing ratio={p?.ratio ?? 0} size={52} stroke={5} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="t-bodyEmphasis">{g.kind === 'minutes_per_week' ? 'Minutos / semana' : 'Sessões / semana'}</div>
                  <MetaLabel>{paused ? 'PAUSADA' : `${p?.progress ?? 0}/${g.target}${p?.met ? ' · META CRAVADA' : ''}`}</MetaLabel>
                </div>
                <span className="tter" style={{ fontSize: 16, flexShrink: 0 }}>Editar ›</span>
              </PressableScale>
            )
          })}
        </div>
      )}

      <PressableScale onClick={goSession} className="btn btn-ghost btn-block" style={{ marginBottom: 'var(--space-lg)' }}>
        Iniciar sessão neste curso
      </PressableScale>

      {/* Tarefas do curso (datas-limite) */}
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
        <h2 className="t-sectionTitle" style={{ margin: '0 0 var(--space-sm)' }}>Tarefas</h2>
        <PressableScale onClick={() => { setEditingTask(null); setTaskFormOpen(true) }} className="chip">+ Tarefa</PressableScale>
      </div>
      {(tasks?.length ?? 0) === 0 ? (
        <p className="t-body tsec" style={{ marginBottom: 'var(--space-lg)' }}>Nenhuma tarefa neste curso.</p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-xs)', marginBottom: 'var(--space-lg)' }}>
          {tasks.slice().sort(sortCourseTasks).map((t) => {
            const done = t.status === 'done'
            return (
              <div key={t.id} className="card interactive" style={{ padding: 'var(--space-sm) var(--space-md)', display: 'flex', alignItems: 'center', gap: 'var(--space-md)' }}>
                <PressableScale onClick={() => toggleTaskDone(t.id)} aria-label={done ? 'Reabrir' : 'Concluir'} className="task-check" data-done={done || undefined}>
                  {done && (
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M4 12l5 5L20 6" /></svg>
                  )}
                </PressableScale>
                <PressableScale as="div" onClick={() => { setEditingTask(t); setTaskFormOpen(true) }} style={{ flex: 1, minWidth: 0, background: 'none', border: 'none', textAlign: 'left' }}>
                  <div className="t-bodyEmphasis" style={{ overflowWrap: 'anywhere', textDecoration: done ? 'line-through' : 'none', opacity: done ? 0.6 : 1 }}>{t.title}</div>
                  {taskKindLabel(t.kind) && <MetaLabel>{taskKindLabel(t.kind)}</MetaLabel>}
                </PressableScale>
                <span className="t-meta tter" style={{ flexShrink: 0 }}>{dueMetaLabel(t.due_date)}</span>
              </div>
            )
          })}
        </div>
      )}

      {/* Notas do curso */}
      <h2 className="t-sectionTitle" style={{ margin: '0 0 var(--space-sm)' }}>Notas</h2>
      {(notes?.length ?? 0) === 0 ? (
        <p className="t-body tsec">Nenhuma anotação ainda.</p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-xs)', marginBottom: 'var(--space-lg)' }}>
          {notes.map((n) => (
            <PressableScale as="div" key={n.id} onClick={() => openNote(n.id)} className="card interactive" style={{ padding: 'var(--space-md)' }}>
              <div className="t-bodyEmphasis" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{n.title}</div>
              <MetaLabel>{relativeFromNow(n.updated_at)}{n.notion_url ? ' · NO NOTION' : ''}</MetaLabel>
            </PressableScale>
          ))}
        </div>
      )}

      {/* Histórico de sessões */}
      <h2 className="t-sectionTitle" style={{ margin: '0 0 var(--space-sm)' }}>Histórico</h2>
      {(sessions?.length ?? 0) === 0 ? (
        <p className="t-body tsec">Sem sessões registradas.</p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-xs)' }}>
          {sessions.map((s) => (
            <div key={s.id} className="card" style={{ padding: 'var(--space-sm) var(--space-md)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <MetaLabel>{relativeFromNow(s.started_at)}</MetaLabel>
              <span className="t-meta" style={{ color: 'var(--text-secondary)' }}>{formatDuration(s.focus_seconds)}</span>
            </div>
          ))}
        </div>
      )}

      <button
        onClick={() => { archiveCourse(id); onClose() }}
        className="btn btn-ghost btn-block"
        style={{ marginTop: 'var(--space-xl)', color: 'var(--text-secondary)' }}
      >
        Arquivar curso
      </button>

      <Sheet open={sheet} onClose={() => { setSheet(false); setEditingGoal(null) }} title={editingGoal ? 'Editar meta' : 'Nova meta'}>
        <div style={{ display: 'flex', gap: 'var(--space-xs)', marginBottom: 'var(--space-md)' }}>
          <PressableScale onClick={() => setKind('minutes_per_week')} className="chip" data-active={kind === 'minutes_per_week'}>Minutos/semana</PressableScale>
          <PressableScale onClick={() => setKind('sessions_per_week')} className="chip" data-active={kind === 'sessions_per_week'}>Sessões/semana</PressableScale>
        </div>
        <input
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          type="number" inputMode="numeric"
          placeholder={kind === 'minutes_per_week' ? 'ex.: 180' : 'ex.: 4'}
          autoFocus style={inputStyle}
        />
        <button className="btn btn-primary btn-block" onClick={saveGoal} style={{ marginTop: 'var(--space-md)' }} disabled={!target}>
          {editingGoal ? 'Salvar alterações' : 'Salvar meta'}
        </button>
        {editingGoal && (
          <div style={{ display: 'flex', gap: 'var(--space-sm)', marginTop: 'var(--space-sm)' }}>
            <button className="btn btn-ghost" style={{ flex: 1 }} onClick={toggleGoalActive}>
              {editingGoal.active ? 'Pausar meta' : 'Reativar meta'}
            </button>
            <button className="btn btn-ghost" style={{ flex: 1, color: 'var(--text-secondary)' }} onClick={removeGoal}>
              Apagar
            </button>
          </div>
        )}
      </Sheet>

      <DisciplineForm
        open={discFormOpen}
        onClose={() => setDiscFormOpen(false)}
        onSubmit={(values) => saveDiscipline({ course_id: id, ...values })}
      />

      <CourseForm
        open={editOpen}
        onClose={() => setEditOpen(false)}
        initial={course}
        onSubmit={(values) => updateCourse(id, values)}
      />

      <TaskForm
        open={taskFormOpen}
        onClose={() => { setTaskFormOpen(false); setEditingTask(null) }}
        initial={editingTask}
        defaultCourseId={id}
        onSubmit={(values) => (editingTask ? updateTask(editingTask.id, values) : createTask(values))}
        onToggleDone={toggleTaskDone}
        onDelete={deleteTask}
      />
    </Overlay>
  )
}

/** Pendentes primeiro (por data/prioridade), concluídas por último. */
function sortCourseTasks(a, b) {
  const ad = a.status === 'done' ? 1 : 0
  const bd = b.status === 'done' ? 1 : 0
  if (ad !== bd) return ad - bd
  return compareTasks(a, b)
}
