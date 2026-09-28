import { useState, useEffect, useRef, useMemo } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db.js'
import { createGoal, deleteGoal, updateGoal, archiveCourse, updateCourse, createTask, updateTask, toggleTaskDone, deleteTask } from '../db/repo.js'
import { weeklyGoalProgress } from '../lib/gamification.js'
import { saveDiscipline, localPortalConfig } from '../db/discipline-repo.js'
import { compareDisciplines, lessonStats, profileLabel, disciplineStatusLabel, hoursLabel, ATTENDANCE_MIN } from '../lib/disciplines.js'
import PortalPanel, { PortalActivityPill } from '../components/PortalPanel.jsx'
import { TZ, formatDuration, formatDayMeta, relativeFromNow, currentWeekRange } from '../lib/time.js'
import { kindLabel, statusLabel, normalizeUrl, COURSE_STATUSES } from '../lib/courses.js'
import { dueMetaLabel, dueBucket, compareTasks, taskKindLabel, formatDateKey } from '../lib/tasks.js'
import { useApp } from '../state/store.jsx'
import { MetaLabel, PressableScale, inputStyle } from '../components/primitives.jsx'
import CategoryGlyph from '../components/CategoryGlyph.jsx'
import ProgressRing from '../components/ProgressRing.jsx'
import Sheet from '../components/Sheet.jsx'
import CourseForm from './CourseForm.jsx'
import DisciplineForm from './DisciplineForm.jsx'
import TaskForm from './TaskForm.jsx'
import Overlay from '../components/Overlay.jsx'
import { Stat, SectionHead, AddButton, EmptyAdd, TaskRow, SectionNav, scrollToSection, Chevron, CheckIcon, PlayIcon } from '../components/DetailBits.jsx'

/**
 * Detalhe de um curso — um PAINEL, não uma pilha de listas.
 *
 * Estrutura: um cabeçalho com o que o curso É (carga horária, ritmo da semana,
 * situação, ação principal) e, abaixo, as seções. No telefone é uma coluna só
 * com uma faixa de atalhos fixa no topo (pular para Notas sem rolar por vinte
 * disciplinas); quando o container tem largura, vira duas colunas — o acervo
 * (disciplinas, notas) à esquerda e o que pede ação (tarefas, metas, portal)
 * à direita — e a faixa de atalhos some, porque tudo já está à vista.
 *
 * A ordem no telefone NÃO é a ordem do DOM: as duas colunas viram
 * `display: contents` e cada seção recebe `order`. Tarefas com prazo sobem
 * para o topo quando há alguma pendente (é a única coisa com data); sem
 * pendência, descem, para não abrir a tela com um vazio.
 */

const NOTES_PREVIEW = 6
const SESSIONS_PREVIEW = 6
const HISTORY_WEEKS = 8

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
  // Só apresentação: filtro de disciplinas e "ver mais" das listas longas.
  const [discFilter, setDiscFilter] = useState('todas')
  const [showDone, setShowDone] = useState(false)
  const [allNotes, setAllNotes] = useState(false)
  const [allSessions, setAllSessions] = useState(false)
  const [portalJob, setPortalJob] = useState(null) // tarefa do portal em andamento (vem do painel)

  const derived = useMemo(() => deriveStats({ sessions, tasks, disciplines, allLessons }), [sessions, tasks, disciplines, allLessons])

  if (!course) return null
  const progByGoal = Object.fromEntries((progress || []).map((p) => [p.goal_id, p]))

  function openNewGoal() {
    setEditingGoal(null); setKind('minutes_per_week'); setTarget(''); setSheet(true)
  }
  function openEditGoal(g) {
    setEditingGoal(g); setKind(g.kind); setTarget(String(g.target)); setSheet(true)
  }
  function openNewTask() { setEditingTask(null); setTaskFormOpen(true) }
  function openEditTask(t) { setEditingTask(t); setTaskFormOpen(true) }

  // Progresso de carga horária: horas focadas (sessões concluídas) vs. carga prevista.
  const { focusedSeconds, weekSeconds, completedCount, lastSession, pending, done, overdueCount, discStats, weeks } = derived
  const workload = Number(course.workload_hours) || 0
  const workloadRatio = workload > 0 ? Math.min(1, focusedSeconds / 3600 / workload) : 0
  const url = normalizeUrl(course.url)
  const kicker = [kindLabel(course.kind), course.institution].filter(Boolean).join(' · ').toUpperCase() || undefined
  const status = course.status || 'ativo'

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
  function archive() {
    if (!window.confirm(`Arquivar "${course.name}"? Notas e sessões continuam guardadas.`)) return
    archiveCourse(id); onClose()
  }

  // Disciplinas: ordenadas, com o filtro por situação (só aparece quando a
  // lista é longa o bastante para cansar).
  const sortedDiscs = (disciplines || []).slice().sort(compareDisciplines)
  const discCounts = sortedDiscs.reduce((acc, d) => { const s = d.status || 'pendente'; acc[s] = (acc[s] || 0) + 1; return acc }, {})
  const discFilters = [{ value: 'todas', label: 'Todas', n: sortedDiscs.length }]
    .concat([['cursando', 'Cursando'], ['pendente', 'A cursar'], ['concluida', 'Concluídas']]
      .filter(([v]) => discCounts[v]).map(([value, label]) => ({ value, label, n: discCounts[value] })))
  const visibleDiscs = discFilter === 'todas' ? sortedDiscs : sortedDiscs.filter((d) => (d.status || 'pendente') === discFilter)
  const discById = Object.fromEntries(sortedDiscs.map((d) => [d.id, d]))

  // Ordem das seções no telefone (e dos atalhos da faixa).
  const sectionOrder = [
    pending.length > 0 && 'tarefas',
    'disciplinas',
    portalProfile && 'portal',
    'metas',
    pending.length === 0 && 'tarefas',
    'notas',
    'historico'
  ].filter(Boolean)
  const order = (key) => ({ order: sectionOrder.indexOf(key) + 1 })
  const navLabels = { tarefas: 'Tarefas', disciplinas: 'Disciplinas', portal: 'Portal', metas: 'Metas', notas: 'Notas', historico: 'Histórico' }

  const shownNotes = allNotes ? notes : (notes || []).slice(0, NOTES_PREVIEW)
  const shownSessions = allSessions ? sessions : (sessions || []).slice(0, SESSIONS_PREVIEW)

  return (
    <Overlay
      wide
      onClose={onClose}
      title={course.name}
      kicker={kicker}
      icon={<CategoryGlyph shape={course.shape} size={26} />}
      actions={
        <PressableScale onClick={() => setEditOpen(true)} className="chip" style={{ flexShrink: 0 }}>Editar</PressableScale>
      }
    >
      <div className="cd-root">
        {/* ---------- Cabeçalho: o curso num relance ---------- */}
        <section className="card cd-hero" aria-label="Resumo do curso">
          <div className="cd-hero-top">
            <div className="cd-hero-ring">
              {workload > 0 ? (
                <ProgressRing ratio={workloadRatio} size={84} stroke={6}>
                  <span className="cd-ring-pct">{Math.round(workloadRatio * 100)}<small>%</small></span>
                </ProgressRing>
              ) : (
                <div className="cd-hero-glyph"><CategoryGlyph shape={course.shape} size={30} /></div>
              )}
            </div>
            <div className="cd-hero-info">
              <div className="cd-hero-big">
                <span className="cd-big-num">{hoursShort(focusedSeconds)}</span>
                <span className="cd-big-unit">{workload > 0 ? `de ${workload}h focadas` : 'focadas no total'}</span>
              </div>
              <MetaLabel style={{ display: 'block', marginTop: 4 }}>
                {[
                  course.instructor,
                  lastSession ? `ÚLTIMA SESSÃO ${relativeFromNow(lastSession.started_at)}` : 'NENHUMA SESSÃO AINDA'
                ].filter(Boolean).join(' · ')}
              </MetaLabel>
            </div>
            <div className="cd-seg" role="radiogroup" aria-label="Situação do curso">
              {COURSE_STATUSES.map((s) => (
                <button
                  key={s.value} type="button" role="radio"
                  aria-checked={status === s.value}
                  data-active={status === s.value || undefined}
                  onClick={() => updateCourse(id, { status: s.value })}
                >
                  {s.label}
                </button>
              ))}
            </div>
            <div className="cd-hero-actions">
              <PressableScale onClick={goSession} className="btn btn-primary">
                <PlayIcon /> Iniciar sessão
              </PressableScale>
              {url && (
                <a href={url} target="_blank" rel="noreferrer" className="btn btn-ghost">Abrir curso ↗</a>
              )}
            </div>
          </div>

          <div className="cd-stats">
            <Stat label="Esta semana" value={weekSeconds ? hoursLabel(weekSeconds) : '—'} />
            <Stat label="Sessões" value={completedCount} />
            <Stat label="Notas" value={notes?.length ?? 0} />
            <Stat
              label={overdueCount ? `${overdueCount} atrasada${overdueCount > 1 ? 's' : ''}` : 'Tarefas abertas'}
              value={pending.length}
              alert={overdueCount > 0}
            />
          </div>
          {portalJob && (
            <div className="cd-hero-activity">
              <PortalActivityPill job={portalJob} onClick={() => scrollToSection('portal')} />
            </div>
          )}
        </section>

        {/* ---------- Atalhos de seção (só quando é uma coluna) ---------- */}
        <SectionNav keys={sectionOrder} labels={navLabels} />

        <div className="cd-layout">
          {/* ===== Coluna do acervo ===== */}
          <div className="cd-main">
            <section id="cd-disciplinas" className="cd-section" style={order('disciplinas')}>
              <SectionHead
                title="Disciplinas" count={sortedDiscs.length || null}
                action={<AddButton onClick={() => setDiscFormOpen(true)}>Disciplina</AddButton>}
              />
              {sortedDiscs.length === 0 ? (
                <EmptyAdd onClick={() => setDiscFormOpen(true)}>Nenhuma disciplina neste programa. Adicionar a primeira</EmptyAdd>
              ) : (
                <>
                  {discStats.videos > 0 && (
                    <p className="cd-sub">
                      {discStats.aboveMin} de {discStats.withVideo} com vídeo acima do mínimo de {Math.round(ATTENDANCE_MIN * 100)}%
                      {discStats.pending > 0 ? ` · ${hoursLabel(discStats.pending)} de vídeo por registrar` : ''}
                    </p>
                  )}
                  {sortedDiscs.length > 5 && discFilters.length > 2 && (
                    <div className="cd-filters" role="tablist" aria-label="Filtrar disciplinas">
                      {discFilters.map((f) => (
                        <PressableScale key={f.value} onClick={() => setDiscFilter(f.value)} className="chip" data-active={discFilter === f.value} role="tab" aria-selected={discFilter === f.value}>
                          {f.label} <span className="cd-chip-n">{f.n}</span>
                        </PressableScale>
                      ))}
                    </div>
                  )}
                  <div className="cd-disc-grid">
                    {visibleDiscs.map((d) => (
                      <DisciplineCard
                        key={d.id} d={d}
                        stats={lessonStats(allLessons?.[d.id] || [])}
                        noteCount={disciplineNotes?.[d.id] || 0}
                        onOpen={() => openDiscipline(d.id)}
                      />
                    ))}
                  </div>
                </>
              )}
            </section>

            <section id="cd-notas" className="cd-section" style={order('notas')}>
              <SectionHead title="Notas" count={notes?.length || null} />
              {(notes?.length ?? 0) === 0 ? (
                <p className="cd-empty">Nenhuma anotação ainda. As notas capturadas neste curso aparecem aqui.</p>
              ) : (
                <div className="card is-rows">
                  {shownNotes.map((n) => {
                    const disc = n.discipline_id ? discById[n.discipline_id] : null
                    return (
                      <PressableScale as="div" key={n.id} onClick={() => openNote(n.id)} className="cd-row cd-row-link" role="button" tabIndex={0}
                        onKeyDown={(e) => { if (e.key === 'Enter') openNote(n.id) }}>
                        <div className="cd-row-body">
                          <div className="t-bodyEmphasis cd-ellipsis">{n.title || 'Sem título'}</div>
                          <MetaLabel>
                            {[
                              relativeFromNow(n.updated_at),
                              disc && (disc.number != null ? `DISC. ${String(disc.number).padStart(2, '0')}` : disc.title.toUpperCase()),
                              n.notion_url && 'NO NOTION'
                            ].filter(Boolean).join(' · ')}
                          </MetaLabel>
                        </div>
                        <Chevron />
                      </PressableScale>
                    )
                  })}
                  {notes.length > NOTES_PREVIEW && (
                    <button type="button" className="cd-more" onClick={() => setAllNotes((v) => !v)}>
                      {allNotes ? 'Mostrar menos' : `Ver todas as ${notes.length} notas`}
                    </button>
                  )}
                </div>
              )}
            </section>
          </div>

          {/* ===== Coluna de ação ===== */}
          <aside className="cd-aside">
            <section id="cd-tarefas" className="cd-section" style={order('tarefas')}>
              <SectionHead
                title="Tarefas" count={pending.length || null}
                action={<AddButton onClick={openNewTask}>Tarefa</AddButton>}
              />
              {(tasks?.length ?? 0) === 0 ? (
                <EmptyAdd onClick={openNewTask}>Sem provas ou entregas com data. Adicionar tarefa</EmptyAdd>
              ) : (
                <div className="card is-rows">
                  {pending.length === 0 && <p className="cd-row cd-empty" style={{ margin: 0 }}>Tudo em dia por aqui.</p>}
                  {pending.map((t) => <TaskRow key={t.id} t={t} onEdit={() => openEditTask(t)} />)}
                  {done.length > 0 && (
                    <button type="button" className="cd-more" onClick={() => setShowDone((v) => !v)} aria-expanded={showDone}>
                      {showDone ? 'Ocultar concluídas' : `${done.length} concluída${done.length > 1 ? 's' : ''}`}
                    </button>
                  )}
                  {showDone && done.map((t) => <TaskRow key={t.id} t={t} onEdit={() => openEditTask(t)} />)}
                </div>
              )}
            </section>

            {/* Portal do curso inteiro: atualizar progresso / buscar arquivos de todas
                as disciplinas de uma vez (o assistir fica por disciplina). */}
            {portalProfile && (
              <section id="cd-portal" className="cd-section cd-portal" style={order('portal')}>
                <SectionHead title="Portal" />
                <PortalPanel
                  profile={portalProfile}
                  title={`Curso inteiro · ${profileLabel(portalProfile)}`}
                  notify={notify}
                  onActivity={setPortalJob}
                />
              </section>
            )}

            <section id="cd-metas" className="cd-section" style={order('metas')}>
              <SectionHead title="Metas da semana" action={<AddButton onClick={openNewGoal}>Meta</AddButton>} />
              {(goals?.length ?? 0) === 0 ? (
                <EmptyAdd onClick={openNewGoal}>Nenhuma meta. Definir minutos ou sessões por semana</EmptyAdd>
              ) : (
                <div className="card is-rows">
                  {goals.map((g) => {
                    const p = progByGoal[g.id]
                    const paused = !g.active
                    const isMin = g.kind === 'minutes_per_week'
                    return (
                      <PressableScale as="div" key={g.id} onClick={() => openEditGoal(g)} className="cd-row cd-row-link" role="button" tabIndex={0}
                        onKeyDown={(e) => { if (e.key === 'Enter') openEditGoal(g) }}
                        style={{ opacity: paused ? 0.55 : 1 }}>
                        <ProgressRing ratio={paused ? 0 : (p?.ratio ?? 0)} size={40} stroke={4}>
                          {p?.met && !paused && <CheckIcon size={14} />}
                        </ProgressRing>
                        <div className="cd-row-body">
                          <div className="t-bodyEmphasis">
                            {p?.progress ?? 0}<span className="tter"> / {g.target} {isMin ? 'min' : g.target === 1 ? 'sessão' : 'sessões'}</span>
                          </div>
                          <MetaLabel>{paused ? 'PAUSADA' : p?.met ? 'META CRAVADA' : isMin ? 'MINUTOS POR SEMANA' : 'SESSÕES POR SEMANA'}</MetaLabel>
                        </div>
                        <Chevron />
                      </PressableScale>
                    )
                  })}
                </div>
              )}
            </section>

            <section id="cd-historico" className="cd-section" style={order('historico')}>
              <SectionHead title="Histórico" count={sessions?.length || null} />
              {(sessions?.length ?? 0) === 0 ? (
                <p className="cd-empty">Sem sessões registradas. O tempo focado neste curso aparece aqui.</p>
              ) : (
                <div className="card is-rows">
                  <WeekBars weeks={weeks} />
                  {shownSessions.map((s) => (
                    <div key={s.id} className="cd-row cd-session">
                      <div className="cd-row-body">
                        <span className="t-label">{formatDayMeta(s.started_at)}</span>
                        <MetaLabel style={{ marginLeft: 8 }}>
                          {s.status === 'paused' ? 'PAUSADA' : s.status === 'running' ? 'EM ANDAMENTO' : sessionWhen(s.started_at)}
                        </MetaLabel>
                      </div>
                      <span className="cd-dur">{formatDuration(s.focus_seconds || 0)}</span>
                    </div>
                  ))}
                  {sessions.length > SESSIONS_PREVIEW && (
                    <button type="button" className="cd-more" onClick={() => setAllSessions((v) => !v)}>
                      {allSessions ? 'Mostrar menos' : `Ver todas as ${sessions.length} sessões`}
                    </button>
                  )}
                </div>
              )}
            </section>

            <div className="cd-section cd-archive" style={{ order: 99 }}>
              <button type="button" onClick={archive}>Arquivar curso</button>
              <span className="t-meta tter">Sai da lista, sem apagar nada. {statusLabel(status) && `Situação atual: ${statusLabel(status).toLowerCase()}.`}</span>
            </div>
          </aside>
        </div>
      </div>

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

/* ------------------------------------------------------------------ derivados */

/** Tudo o que o painel mostra e não está pronto no banco — puro, recalculado por memo. */
function deriveStats({ sessions, tasks, disciplines, allLessons }) {
  const completed = (sessions || []).filter((s) => s.status === 'completed')
  const focusedSeconds = completed.reduce((a, s) => a + (s.focus_seconds || 0), 0)
  const { from, to } = currentWeekRange()
  const weekSeconds = completed.filter((s) => s.started_at >= from && s.started_at < to).reduce((a, s) => a + (s.focus_seconds || 0), 0)

  // Últimas N semanas (segunda a domingo, no fuso de SP), da mais antiga à atual.
  const weekStart = new Date(from).getTime()
  const weeks = Array.from({ length: HISTORY_WEEKS }, (_, i) => {
    const start = weekStart - (HISTORY_WEEKS - 1 - i) * 7 * 86400000
    return { start, seconds: 0, current: i === HISTORY_WEEKS - 1 }
  })
  for (const s of completed) {
    const t = new Date(s.started_at).getTime()
    const idx = Math.floor((t - weeks[0].start) / (7 * 86400000))
    if (idx >= 0 && idx < HISTORY_WEEKS) weeks[idx].seconds += s.focus_seconds || 0
  }

  const sorted = (tasks || []).slice().sort(compareTasks)
  const pending = sorted.filter((t) => t.status !== 'done')
  const done = sorted.filter((t) => t.status === 'done')
  const overdueCount = pending.filter((t) => dueBucket(t.due_date) === 'overdue').length

  let withVideo = 0, aboveMin = 0, videos = 0, pendingSecs = 0
  for (const d of disciplines || []) {
    const st = lessonStats(allLessons?.[d.id] || [])
    if (!st.videos) continue
    withVideo++; videos += st.videos
    if (st.ratio >= ATTENDANCE_MIN) aboveMin++
    pendingSecs += Math.max(0, st.duration - st.registered)
  }

  return {
    focusedSeconds, weekSeconds, weeks,
    completedCount: completed.length,
    lastSession: (sessions || [])[0] || null,
    pending, done, overdueCount,
    discStats: { withVideo, aboveMin, videos, pending: pendingSecs }
  }
}

/** Complemento da data na linha de sessão: dia da semana e, se recente, "há 3 h". */
function sessionWhen(iso) {
  const wd = new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, weekday: 'short' }).format(new Date(iso)).replace('.', '').toUpperCase()
  const recent = Date.now() - new Date(iso).getTime() < 7 * 86400000
  return recent ? `${wd} · ${relativeFromNow(iso)}` : wd
}

/** 45000 → '12,5h' · 1800 → '30min' (número do cabeçalho: curto, uma casa). */
function hoursShort(seconds) {
  const h = (seconds || 0) / 3600
  if (h === 0) return '0h'
  if (h < 1) return `${Math.round(h * 60)}min`
  return `${h >= 100 ? Math.round(h) : h.toFixed(1).replace('.', ',').replace(',0', '')}h`
}

/* ------------------------------------------------------------------ peças */

function DisciplineCard({ d, stats, noteCount, onOpen }) {
  const pct = Math.round(stats.ratio * 100)
  const met = stats.ratio >= ATTENDANCE_MIN
  const st = d.status || 'pendente'
  return (
    <PressableScale
      as="div" onClick={onOpen} className="card interactive cd-disc" role="button" tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'Enter') onOpen() }}
      data-status={st}
    >
      <span className="cd-disc-num">{d.number != null ? String(d.number).padStart(2, '0') : '·'}</span>
      <div className="cd-disc-body">
        <span className="cd-disc-status">
          {st === 'cursando' && <span className="cd-dot" aria-hidden="true" />}
          {disciplineStatusLabel(st)}
        </span>
        <div className="cd-disc-title">{d.title}</div>
        {stats.videos > 0 && (stats.registered > 0 || st !== 'pendente') ? (
          <div className="cd-disc-meter">
            <div className="meter" data-met={met ? '' : undefined}>
              <span style={{ width: `${pct}%` }} />
              <i style={{ left: `${ATTENDANCE_MIN * 100}%` }} />
            </div>
            <span className="cd-disc-pct">{pct}%</span>
          </div>
        ) : null}
        <MetaLabel micro>
          {[
            stats.videos > 0 && `${stats.done}/${stats.videos} aulas`,
            noteCount ? `${noteCount} nota${noteCount > 1 ? 's' : ''}` : 'sem nota'
          ].filter(Boolean).join(' · ')}
        </MetaLabel>
      </div>
    </PressableScale>
  )
}

/** Oito semanas de tempo focado — o ritmo do curso, que a lista de sessões sozinha não mostra. */
function WeekBars({ weeks }) {
  const max = Math.max(...weeks.map((w) => w.seconds), 1)
  const total = weeks.reduce((a, w) => a + w.seconds, 0)
  return (
    <div className="cd-weeks">
      <div className="cd-weeks-head">
        <MetaLabel micro>Últimas {weeks.length} semanas</MetaLabel>
        <MetaLabel micro>{total ? hoursLabel(total) : 'Sem tempo focado'}</MetaLabel>
      </div>
      <div className="cd-weeks-bars" role="img" aria-label={`Tempo focado nas últimas ${weeks.length} semanas`}>
        {weeks.map((w) => (
          <div key={w.start} className="cd-week" data-current={w.current || undefined} title={`${formatDayMeta(new Date(w.start).toISOString())}: ${hoursLabel(w.seconds)}`}>
            <span style={{ height: `${w.seconds ? Math.max(6, (w.seconds / max) * 100) : 0}%` }} />
          </div>
        ))}
      </div>
      <div className="cd-weeks-axis">
        <MetaLabel micro>{formatDayMeta(new Date(weeks[0].start).toISOString())}</MetaLabel>
        <MetaLabel micro>Esta semana</MetaLabel>
      </div>
    </div>
  )
}
