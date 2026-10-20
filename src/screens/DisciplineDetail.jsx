import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db.js'
import { fileUrl } from '../api/client.js'
import { startSession, createTask, updateTask, toggleTaskDone, deleteTask } from '../db/repo.js'
import {
  saveDiscipline, deleteDiscipline, createNoteInDiscipline,
  uploadDisciplineFile, deleteDisciplineFile
} from '../db/discipline-repo.js'
import {
  ATTENDANCE_MIN, DONE_RATIO, FILE_KINDS,
  periodLabel, profileOf, profileLabel, disciplineStatusLabel,
  parseParts, partRatio, lessonStats, isVideoLesson, hoursLabel, clockLabel,
  guessFileKind, sizeLabel, assistirEstimateSeconds, remainingToSee, assistirLive
} from '../lib/disciplines.js'
import { relativeFromNow } from '../lib/time.js'
import { compareTasks } from '../lib/tasks.js'
import { normalizeUrl } from '../lib/courses.js'
import { useApp } from '../state/store.jsx'
import { MetaLabel, PressableScale } from '../components/primitives.jsx'
import CategoryGlyph from '../components/CategoryGlyph.jsx'
import ProgressRing from '../components/ProgressRing.jsx'
import Overlay from '../components/Overlay.jsx'
import DisciplineForm from './DisciplineForm.jsx'
import TaskForm from './TaskForm.jsx'
import FileViewer from '../components/FileViewer.jsx'
import PortalPanel, { PortalActivityPill } from '../components/PortalPanel.jsx'
import { Stat, SectionHead, AddButton, EmptyAdd, TaskRow, SectionNav, scrollToSection, Chevron, CheckIcon, PlayIcon } from '../components/DetailBits.jsx'

/**
 * Página de UMA disciplina: progresso do portal, aulas, nota(s), arquivos no R2,
 * tarefas, revisão e sessões. Tudo por `useLiveQuery` — escrever redesenha só.
 *
 * Mesmo esqueleto do detalhe de curso (ver CourseDetail): cabeçalho-resumo,
 * faixa de atalhos em coluna única, e duas colunas com largura — o conteúdo
 * (aulas, notas, arquivos) à esquerda e o que pede ação (tarefas, portal) à
 * direita. No telefone o portal sobe para logo depois do cabeçalho: é a partir
 * dele que as aulas se atualizam, e ver a tarefa rodando sem rolar importa.
 */

const LESSONS_PREVIEW = 8
const NOTES_PREVIEW = 6
const FILES_PREVIEW = 5

export default function DisciplineDetail({ id, onClose }) {
  const { openNote, goSession, notify } = useApp()
  const disc = useLiveQuery(() => db.disciplines.get(id), [id])
  const course = useLiveQuery(() => (disc ? db.courses.get(disc.course_id) : undefined), [disc?.course_id])
  const lessons = useLiveQuery(() => db.discipline_lessons.where('discipline_id').equals(id).sortBy('position'), [id], [])
  const files = useLiveQuery(() => db.files.where('discipline_id').equals(id).toArray(), [id], [])
  const notes = useLiveQuery(() => db.notes.where('discipline_id').equals(id).reverse().sortBy('updated_at'), [id], [])
  const tasks = useLiveQuery(() => db.tasks.where('discipline_id').equals(id).toArray(), [id], [])
  const reviewCount = useLiveQuery(() => db.review_items.where('discipline_id').equals(id).count(), [id], 0)
  const sessions = useLiveQuery(() => db.study_sessions.where('discipline_id').equals(id).toArray(), [id], [])

  const [editOpen, setEditOpen] = useState(false)
  const [taskFormOpen, setTaskFormOpen] = useState(false)
  const [editingTask, setEditingTask] = useState(null)
  const [viewing, setViewing] = useState(null) // arquivo aberto no visualizador
  // Só apresentação.
  const [portalJob, setPortalJob] = useState(null)
  const [showDone, setShowDone] = useState(false)
  const [allLessons, setAllLessons] = useState(false)
  const [allNotes, setAllNotes] = useState(false)
  // Relógio da aula que está tocando: só enquanto há "registrar tempo" rodando.
  const [, setTick] = useState(0)
  const assistindo = portalJob?.kind === 'assistir' && portalJob?.status === 'rodando'
  useEffect(() => {
    if (!assistindo) return
    const t = setInterval(() => setTick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [assistindo])

  if (!disc) return null
  const stats = lessonStats(lessons)
  const focused = (sessions || []).filter((s) => s.status === 'completed').reduce((a, s) => a + (s.focus_seconds || 0), 0)
  const profile = profileOf(disc)
  const portalUrl = normalizeUrl(course?.url)
  const videoLessons = (lessons || []).filter(isVideoLesson)
  const st = disc.status || 'pendente'
  const met = stats.ratio >= ATTENDANCE_MIN
  const pct = Math.round(stats.ratio * 100)
  // Quanto falta para TODAS as aulas ficarem vistas (≥95%) — e quanto isso
  // leva registrando a 2× (a velocidade padrão do painel), um vídeo por vez.
  const toSee = remainingToSee(lessons)
  const etaAll = assistirEstimateSeconds(lessons, { velocidade: 2 })
  const live = portalJob?.status === 'rodando' ? assistirLive(portalJob) : null

  const sortedTasks = (tasks || []).slice().sort(compareTasks)
  const pending = sortedTasks.filter((t) => t.status !== 'done')
  const done = sortedTasks.filter((t) => t.status === 'done')

  async function newNote() {
    const n = await createNoteInDiscipline(disc)
    openNote(n.id)
  }
  async function startHere() {
    const active = await db.study_sessions.where('status').anyOf('running', 'paused').count()
    if (active === 0) await startSession(disc.course_id, notes?.[0]?.id || null, 'off', disc.id)
    goSession()
  }
  function openNewTask() { setEditingTask(null); setTaskFormOpen(true) }

  // Ordem das seções em coluna única (e dos atalhos).
  const sectionOrder = [
    pending.length > 0 && 'tarefas',
    profile && 'portal',
    videoLessons.length > 0 && 'aulas',
    'notas',
    'arquivos',
    pending.length === 0 && 'tarefas'
  ].filter(Boolean)
  const order = (key) => ({ order: sectionOrder.indexOf(key) + 1 })
  const navLabels = { tarefas: 'Tarefas', portal: 'Portal', aulas: 'Aulas', notas: 'Notas', arquivos: 'Arquivos' }

  const kicker = [disc.number != null ? `DISCIPLINA ${String(disc.number).padStart(2, '0')}` : 'DISCIPLINA', course?.name?.toUpperCase()].filter(Boolean).join(' · ')
  const shownLessons = allLessons ? videoLessons : videoLessons.slice(0, LESSONS_PREVIEW)
  const shownNotes = allNotes ? notes : (notes || []).slice(0, NOTES_PREVIEW)

  return (
    <Overlay
      wide
      onClose={onClose}
      title={disc.title}
      kicker={kicker}
      icon={<CategoryGlyph shape={course?.shape || 'dot'} size={24} />}
      actions={<PressableScale onClick={() => setEditOpen(true)} className="chip" style={{ flexShrink: 0 }}>Editar</PressableScale>}
    >
      <div className="cd-root">
        {/* ---------- Cabeçalho: a disciplina num relance ---------- */}
        <section className="card cd-hero" aria-label="Resumo da disciplina">
          <div className="cd-hero-top">
            <div className="cd-hero-ring">
              {stats.videos > 0 ? (
                <ProgressRing ratio={stats.ratio} size={84} stroke={6}>
                  <span className="cd-ring-pct">{pct}<small>%</small></span>
                </ProgressRing>
              ) : (
                <div className="cd-hero-glyph"><CategoryGlyph shape={course?.shape || 'dot'} size={30} /></div>
              )}
            </div>
            <div className="cd-hero-info">
              <div className="cd-hero-big">
                {stats.videos > 0 ? (
                  <>
                    <span className="cd-big-num">{hoursLabel(stats.registered)}</span>
                    <span className="cd-big-unit">de {hoursLabel(stats.duration)} registrados</span>
                  </>
                ) : (
                  <>
                    <span className="cd-big-num">{focused > 0 ? hoursLabel(focused) : '0min'}</span>
                    <span className="cd-big-unit">estudados</span>
                  </>
                )}
              </div>
              <MetaLabel style={{ display: 'block', marginTop: 4 }}>
                {[disciplineStatusLabel(st), disc.professor, periodLabel(disc.period)].filter(Boolean).join(' · ')}
              </MetaLabel>
              {portalUrl && (
                <a href={portalUrl} target="_blank" rel="noreferrer" className="cd-hero-link">Abrir no portal ↗</a>
              )}
            </div>

            {/* Frequência vs. mínimo exigido — no lugar da situação do curso */}
            <div className="cd-seg-slot">
              {stats.videos > 0 ? (
                <div className="cd-attendance">
                  <div className="meter" data-met={met ? '' : undefined}>
                    <span style={{ width: `${pct}%` }} />
                    <i style={{ left: `${ATTENDANCE_MIN * 100}%` }} />
                  </div>
                  <MetaLabel micro>
                    {met ? 'Acima do mínimo de 75%' : `Faltam ${Math.max(0, Math.round((ATTENDANCE_MIN - stats.ratio) * 100))}% para o mínimo de 75%`}
                    {toSee.lessonsLeft > 0 && etaAll > 0 ? ` · ~${hoursLabel(etaAll)} a 2× para ver tudo` : ''}
                  </MetaLabel>
                </div>
              ) : (
                <MetaLabel micro>{profile ? 'Sem progresso do portal ainda — atualize pelo painel do portal' : 'Sem progresso do portal'}</MetaLabel>
              )}
            </div>

            <div className="cd-hero-actions">
              <PressableScale onClick={startHere} className="btn btn-primary"><PlayIcon /> Estudar</PressableScale>
              <PressableScale onClick={newNote} className="btn btn-ghost">+ Nota</PressableScale>
            </div>
          </div>

          <div className="cd-stats">
            <Stat label="Aulas vistas" value={stats.videos ? `${stats.done}/${stats.videos}` : '—'} />
            <Stat label="Estudado" value={focused ? hoursLabel(focused) : '—'} />
            <Stat label="Notas" value={notes?.length ?? 0} />
            <Stat label="Itens de revisão" value={reviewCount || 0} />
          </div>

          {portalJob && (
            <div className="cd-hero-activity">
              <PortalActivityPill job={portalJob} onClick={() => scrollToSection('portal')} />
            </div>
          )}
        </section>

        <SectionNav keys={sectionOrder} labels={navLabels} />

        <div className="cd-layout">
          {/* ===== Conteúdo ===== */}
          <div className="cd-main">
            {videoLessons.length > 0 && (
              <section id="cd-aulas" className="cd-section" style={order('aulas')}>
                <SectionHead title="Aulas" count={`${stats.done}/${stats.videos}`} />
                <p className="cd-sub">
                  {toSee.lessonsLeft === 0
                    ? 'Todas as aulas vistas.'
                    : `${toSee.lessonsLeft} ${toSee.lessonsLeft === 1 ? 'aula por ver' : 'aulas por ver'} · ${hoursLabel(toSee.videoLeft)} de vídeo · ~${hoursLabel(etaAll)} a 2× para marcar tudo como visto`}
                </p>
                <div className="card is-rows">
                  {shownLessons.map((l) => <LessonRow key={l.id} lesson={l} live={live && live.itemId === l.item_id ? live : null} />)}
                  {videoLessons.length > LESSONS_PREVIEW && (
                    <button type="button" className="cd-more" onClick={() => setAllLessons((v) => !v)}>
                      {allLessons ? 'Mostrar menos' : `Ver todas as ${videoLessons.length} aulas`}
                    </button>
                  )}
                </div>
              </section>
            )}

            <section id="cd-notas" className="cd-section" style={order('notas')}>
              <SectionHead title="Notas" count={notes?.length || null} action={<AddButton onClick={newNote}>Nota</AddButton>} />
              {(notes?.length ?? 0) === 0 ? (
                <EmptyAdd onClick={newNote}>Nenhuma nota nesta disciplina. Começar uma</EmptyAdd>
              ) : (
                <div className="card is-rows">
                  {shownNotes.map((n) => (
                    <PressableScale as="div" key={n.id} onClick={() => openNote(n.id)} className="cd-row cd-row-link" role="button" tabIndex={0}
                      onKeyDown={(e) => { if (e.key === 'Enter') openNote(n.id) }}>
                      <div className="cd-row-body">
                        <div className="t-bodyEmphasis cd-ellipsis">{n.title || 'Sem título'}</div>
                        <MetaLabel>{relativeFromNow(n.updated_at)}{n.notion_url ? ' · NO NOTION' : ''}</MetaLabel>
                      </div>
                      <Chevron />
                    </PressableScale>
                  ))}
                  {notes.length > NOTES_PREVIEW && (
                    <button type="button" className="cd-more" onClick={() => setAllNotes((v) => !v)}>
                      {allNotes ? 'Mostrar menos' : `Ver todas as ${notes.length} notas`}
                    </button>
                  )}
                </div>
              )}
            </section>

            <FilesSection style={order('arquivos')} discipline={disc} files={files || []} onOpen={setViewing} notify={notify} />
          </div>

          {/* ===== Ação ===== */}
          <aside className="cd-aside">
            <section id="cd-tarefas" className="cd-section" style={order('tarefas')}>
              <SectionHead title="Tarefas" count={pending.length || null} action={<AddButton onClick={openNewTask}>Tarefa</AddButton>} />
              {sortedTasks.length === 0 ? (
                <EmptyAdd onClick={openNewTask}>Sem provas ou entregas com data. Adicionar tarefa</EmptyAdd>
              ) : (
                <div className="card is-rows">
                  {pending.length === 0 && <p className="cd-row cd-empty" style={{ margin: 0 }}>Tudo em dia por aqui.</p>}
                  {pending.map((t) => <TaskRow key={t.id} t={t} onEdit={() => { setEditingTask(t); setTaskFormOpen(true) }} />)}
                  {done.length > 0 && (
                    <button type="button" className="cd-more" onClick={() => setShowDone((v) => !v)} aria-expanded={showDone}>
                      {showDone ? 'Ocultar concluídas' : `${done.length} concluída${done.length > 1 ? 's' : ''}`}
                    </button>
                  )}
                  {showDone && done.map((t) => <TaskRow key={t.id} t={t} onEdit={() => { setEditingTask(t); setTaskFormOpen(true) }} />)}
                </div>
              )}
            </section>

            {/* Portal: progresso + arquivos + registrar tempo (só quando a disciplina está ligada ao portal) */}
            {profile && (
              <section id="cd-portal" className="cd-section cd-portal" style={order('portal')}>
                <SectionHead title="Portal" />
                <PortalPanel
                  disciplineId={disc.id}
                  profile={profile}
                  title={`Esta disciplina · ${profileLabel(profile)}`}
                  allowAssistir
                  lessons={lessons || []}
                  notify={notify}
                  onActivity={setPortalJob}
                />
              </section>
            )}
          </aside>
        </div>
      </div>

      <DisciplineForm
        open={editOpen}
        onClose={() => setEditOpen(false)}
        initial={disc}
        onSubmit={(values) => saveDiscipline({ id: disc.id, ...values })}
        onDelete={() => { deleteDiscipline(disc.id); onClose() }}
      />
      <TaskForm
        open={taskFormOpen}
        onClose={() => { setTaskFormOpen(false); setEditingTask(null) }}
        initial={editingTask}
        defaultCourseId={disc.course_id}
        onSubmit={(values) => (editingTask
          ? updateTask(editingTask.id, values)
          : createTask({ ...values, course_id: disc.course_id, discipline_id: disc.id }))}
        onToggleDone={toggleTaskDone}
        onDelete={deleteTask}
      />
      {viewing && <FileViewer file={viewing} onClose={() => setViewing(null)} />}
    </Overlay>
  )
}

/** Uma aula: anel do que o portal registrou e as partes expansíveis. */
function LessonRow({ lesson, live = null }) {
  const [open, setOpen] = useState(false)
  const parts = parseParts(lesson)
  let dur = 0, reg = 0
  for (const p of parts) { if (p.duracao_s) { dur += p.duracao_s; reg += Math.min(p.posicao_s || 0, p.duracao_s) } }
  const ratio = dur ? reg / dur : 0
  const seen = ratio >= DONE_RATIO
  return (
    <div className="cd-lesson" data-open={open || undefined} data-live={live ? '' : undefined}>
      <button type="button" className="cd-row cd-row-link cd-lesson-btn" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <ProgressRing ratio={ratio} size={32} stroke={3}>
          {seen ? <CheckIcon size={12} /> : <span className="cd-lesson-pct">{Math.round(ratio * 100)}</span>}
        </ProgressRing>
        <span className="cd-row-body">
          <span className="t-bodyEmphasis cd-ellipsis" style={{ display: 'block' }}>{lesson.title}</span>
          {live ? (
            <span className="cd-lesson-live">
              <span className="pp-spinner" aria-hidden="true" />
              Tocando{live.parteN ? ` parte ${live.parteN}/${live.partesTotal}` : ''} · {clockLabel(live.pos)} / {clockLabel(live.dur)}
            </span>
          ) : (
            <MetaLabel>{hoursLabel(reg)} / {hoursLabel(dur)}{parts.length > 1 ? ` · ${parts.length} partes` : ''}</MetaLabel>
          )}
        </span>
        <svg className="cd-chevron cd-lesson-chev" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      {open && (
        <ul className="lesson-parts cd-lesson-parts">
          {parts.map((p, i) => (
            <li key={p.parte_id || i}>
              <span className="t-body" style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {p.titulo}{p.docente ? ` · ${p.docente}` : ''}
              </span>
              <span className="t-meta tter">{Math.round(partRatio(p) * 100)}% · {hoursLabel(p.duracao_s || 0)}</span>
              <div className="meter" data-met={partRatio(p) >= 0.95 ? '' : undefined}><span style={{ width: `${Math.round(partRatio(p) * 100)}%` }} /></div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** Arquivos no R2, agrupados por tipo, com envio (botão + arrastar e soltar em qualquer ponto da seção). */
function FilesSection({ discipline, files, onOpen, notify, style }) {
  const inputRef = useRef(null)
  const [over, setOver] = useState(false)
  const [busy, setBusy] = useState(false)
  const [expanded, setExpanded] = useState({}) // grupo → mostrar todos

  async function send(list) {
    const arr = [...list]
    if (!arr.length) return
    setBusy(true)
    let ok = 0, dup = 0
    try {
      for (const f of arr) {
        try {
          const r = await uploadDisciplineFile(discipline, f, guessFileKind(f.name, f.size))
          r.duplicate ? dup++ : ok++
        } catch (e) { notify?.(`Falha ao enviar ${f.name}: ${e?.detail || e?.message || e}`) }
      }
      if (ok || dup) notify?.(`${ok} ${ok === 1 ? 'arquivo enviado' : 'arquivos enviados'}${dup ? ` · ${dup} já existia` : ''}.`)
    } finally { setBusy(false) }
  }

  const pick = () => inputRef.current?.click()
  const byKind = FILE_KINDS.map((k) => ({ ...k, items: files.filter((f) => f.kind === k.value) })).filter((g) => g.items.length)

  return (
    <section
      id="cd-arquivos" className="cd-section cd-files" style={style}
      data-over={over || undefined}
      onDragOver={(e) => { e.preventDefault(); setOver(true) }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(false) }}
      onDrop={(e) => { e.preventDefault(); setOver(false); send(e.dataTransfer.files) }}
    >
      <SectionHead
        title="Arquivos" count={files.length || null}
        action={busy
          ? <span className="cd-add" aria-live="polite"><span className="pp-spinner" aria-hidden="true" /> Enviando…</span>
          : <AddButton onClick={pick}>Arquivo</AddButton>}
      />
      <input ref={inputRef} type="file" multiple hidden onChange={(e) => { send(e.target.files); e.target.value = '' }} />
      {byKind.length === 0 ? (
        <EmptyAdd onClick={pick}>Arraste PDFs, legendas (.vtt) e materiais aqui, ou toque para escolher</EmptyAdd>
      ) : (
        <div className="stack">
          {byKind.map((g) => {
            const all = expanded[g.value]
            const shown = all ? g.items : g.items.slice(0, FILES_PREVIEW)
            return (
              <div key={g.value} className="card is-rows">
                <div className="cd-group-head">
                  <MetaLabel micro>{g.label}</MetaLabel>
                  <MetaLabel micro>{g.items.length}</MetaLabel>
                </div>
                {shown.map((f) => <FileRow key={f.id} file={f} onOpen={onOpen} notify={notify} />)}
                {g.items.length > FILES_PREVIEW && (
                  <button type="button" className="cd-more" onClick={() => setExpanded((x) => ({ ...x, [g.value]: !all }))}>
                    {all ? 'Mostrar menos' : `Ver todos os ${g.items.length}`}
                  </button>
                )}
              </div>
            )
          })}
          <p className="cd-drop-hint">Arraste arquivos para esta seção para enviar.</p>
        </div>
      )}
    </section>
  )
}

function FileRow({ file, onOpen, notify }) {
  const ext = (file.name.split('.').pop() || '').slice(0, 4)
  const viewable = /pdf|vtt|text|markdown|image/.test(file.mime)
  const open = () => (viewable ? onOpen(file) : window.open(fileUrl(file.id), '_blank'))
  return (
    <div className="cd-row cd-file">
      <span className="file-ext">{ext}</span>
      <PressableScale as="div" onClick={open} className="cd-row-body cd-file-body" role="button" tabIndex={0}
        onKeyDown={(e) => { if (e.key === 'Enter') open() }}>
        <div className="t-body cd-ellipsis">{file.name}</div>
        <MetaLabel>{sizeLabel(file.size)}</MetaLabel>
      </PressableScale>
      <a href={fileUrl(file.id, { download: true })} className="cd-icon-btn" aria-label={`Baixar ${file.name}`} title="Baixar">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></svg>
      </a>
      <button
        type="button" className="cd-icon-btn" aria-label={`Excluir ${file.name}`} title="Excluir"
        onClick={() => { if (window.confirm(`Excluir ${file.name}?`)) { deleteDisciplineFile(file.id); notify?.('Arquivo excluído.') } }}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12" /></svg>
      </button>
    </div>
  )
}
