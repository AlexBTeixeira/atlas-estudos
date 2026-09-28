import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db.js'
import { api, fileUrl } from '../api/client.js'
import { startSession, createTask, updateTask, toggleTaskDone, deleteTask } from '../db/repo.js'
import {
  saveDiscipline, deleteDiscipline, createNoteInDiscipline,
  uploadDisciplineFile, renameDisciplineFile, deleteDisciplineFile
} from '../db/discipline-repo.js'
import {
  ATTENDANCE_MIN, FILE_KINDS,
  periodLabel, profileOf, profileLabel,
  parseParts, partRatio, lessonStats, isVideoLesson, hoursLabel, clockLabel,
  fileKindLabel, guessFileKind, sizeLabel, parseVtt, JOB_STATUS_LABEL, isActiveJob
} from '../lib/disciplines.js'
import { relativeFromNow, formatDuration } from '../lib/time.js'
import { dueMetaLabel, taskKindLabel, compareTasks } from '../lib/tasks.js'
import { normalizeUrl } from '../lib/courses.js'
import { useApp } from '../state/store.jsx'
import { MetaLabel, PressableScale } from '../components/primitives.jsx'
import CategoryGlyph from '../components/CategoryGlyph.jsx'
import ProgressRing from '../components/ProgressRing.jsx'
import Overlay from '../components/Overlay.jsx'
import DisciplineForm from './DisciplineForm.jsx'
import TaskForm from './TaskForm.jsx'
import FileViewer from '../components/FileViewer.jsx'
import PortalPanel from '../components/PortalPanel.jsx'

/**
 * Página de UMA disciplina: progresso do portal, aulas, nota(s), arquivos no R2,
 * tarefas, revisão e sessões. Tudo por `useLiveQuery` — escrever redesenha só.
 */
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

  if (!disc) return null
  const stats = lessonStats(lessons)
  const focused = (sessions || []).filter((s) => s.status === 'completed').reduce((a, s) => a + (s.focus_seconds || 0), 0)
  const profile = profileOf(disc)
  const portalUrl = normalizeUrl(course?.url)
  const meta = [disc.professor, periodLabel(disc.period)].filter(Boolean)
  const videoLessons = (lessons || []).filter(isVideoLesson)

  async function newNote() {
    const n = await createNoteInDiscipline(disc)
    openNote(n.id)
  }
  async function startHere() {
    const active = await db.study_sessions.where('status').anyOf('running', 'paused').count()
    if (active === 0) await startSession(disc.course_id, notes?.[0]?.id || null, 'off', disc.id)
    goSession()
  }

  return (
    <Overlay
      onClose={onClose}
      title={disc.title}
      kicker={[disc.number != null ? `DISCIPLINA ${String(disc.number).padStart(2, '0')}` : 'DISCIPLINA', course?.name?.toUpperCase()].filter(Boolean).join(' · ')}
      icon={<CategoryGlyph shape={course?.shape || 'dot'} size={24} />}
      actions={<PressableScale onClick={() => setEditOpen(true)} className="chip" style={{ flexShrink: 0 }}>Editar</PressableScale>}
    >
      {/* Cabeçalho: progresso do portal (quando há vídeo) + metadados */}
      <div className="card" style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-md)', marginBottom: 'var(--space-lg)' }}>
        {stats.videos > 0 && (
          <ProgressRing ratio={stats.ratio} size={60} stroke={5}>
            <span className="t-meta tter" style={{ fontSize: 13 }}>{Math.round(stats.ratio * 100)}%</span>
          </ProgressRing>
        )}
        <div style={{ flex: 1, minWidth: 0 }}>
          {meta.length > 0 && <div className="t-bodyEmphasis" style={{ marginBottom: 4 }}>{meta.join(' · ')}</div>}
          {stats.videos > 0
            ? <MetaLabel>{hoursLabel(stats.registered)} DE {hoursLabel(stats.duration)} REGISTRADOS · {stats.done}/{stats.videos} AULAS</MetaLabel>
            : <MetaLabel>{focused > 0 ? `${formatDuration(focused)} ESTUDADOS` : 'SEM PROGRESSO DO PORTAL'}</MetaLabel>}
          {portalUrl && (
            <div style={{ marginTop: 6 }}>
              <a href={portalUrl} target="_blank" rel="noreferrer" className="t-meta uppercase" style={{ color: 'var(--brand-fallback)', textDecoration: 'none' }}>
                Abrir no portal ↗
              </a>
            </div>
          )}
        </div>
      </div>

      {/* Frequência vs. mínimo exigido */}
      {stats.videos > 0 && (
        <div style={{ marginBottom: 'var(--space-lg)' }}>
          <div className="meter" data-met={stats.ratio >= ATTENDANCE_MIN ? '' : undefined} style={{ height: 8 }}>
            <span style={{ width: `${Math.round(stats.ratio * 100)}%` }} />
            <i style={{ left: `${ATTENDANCE_MIN * 100}%` }} />
          </div>
          <MetaLabel style={{ marginTop: 6 }}>
            {stats.ratio >= ATTENDANCE_MIN ? 'ACIMA DO MÍNIMO' : `FALTAM ${Math.max(0, Math.round((ATTENDANCE_MIN - stats.ratio) * 100))}% PARA O MÍNIMO DE 75%`}
          </MetaLabel>
        </div>
      )}

      {/* Portal: progresso + arquivos + registrar tempo (só quando a disciplina está ligada ao portal) */}
      {profile && (
        <PortalPanel
          disciplineId={disc.id}
          profile={profile}
          title={`Portal — ${profileLabel(profile)}`}
          allowAssistir
          lessons={lessons || []}
          notify={notify}
        />
      )}

      {/* Aulas do portal */}
      {videoLessons.length > 0 && (
        <>
          <div className="section-head"><h2 className="t-sectionTitle">Aulas</h2></div>
          <div className="card is-rows" style={{ marginBottom: 'var(--space-lg)' }}>
            {videoLessons.map((l) => <LessonRow key={l.id} lesson={l} />)}
          </div>
        </>
      )}

      {/* Arquivos */}
      <FilesSection
        discipline={disc}
        files={files || []}
        onOpen={setViewing}
        notify={notify}
      />

      {/* Notas */}
      <div className="section-head">
        <h2 className="t-sectionTitle">Notas</h2>
        <PressableScale onClick={newNote} className="chip">+ Nota</PressableScale>
      </div>
      {(notes?.length ?? 0) === 0 ? (
        <p className="t-body tsec" style={{ marginBottom: 'var(--space-lg)' }}>Nenhuma nota nesta disciplina.</p>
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

      {/* Revisão + sessão */}
      <div style={{ display: 'flex', gap: 'var(--space-sm)', marginBottom: 'var(--space-lg)' }}>
        <PressableScale onClick={startHere} className="btn btn-ghost" style={{ flex: 1 }}>Estudar</PressableScale>
        {reviewCount > 0 && (
          <span className="chip" style={{ alignSelf: 'center' }}>{reviewCount} {reviewCount === 1 ? 'item de revisão' : 'itens de revisão'}</span>
        )}
      </div>

      {/* Tarefas */}
      <div className="section-head">
        <h2 className="t-sectionTitle">Tarefas</h2>
        <PressableScale onClick={() => { setEditingTask(null); setTaskFormOpen(true) }} className="chip">+ Tarefa</PressableScale>
      </div>
      {(tasks?.length ?? 0) === 0 ? (
        <p className="t-body tsec" style={{ marginBottom: 'var(--space-lg)' }}>Nenhuma tarefa nesta disciplina.</p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-xs)', marginBottom: 'var(--space-lg)' }}>
          {tasks.slice().sort(sortTasks).map((t) => {
            const done = t.status === 'done'
            return (
              <div key={t.id} className="card interactive" style={{ padding: 'var(--space-sm) var(--space-md)', display: 'flex', alignItems: 'center', gap: 'var(--space-md)' }}>
                <PressableScale onClick={() => toggleTaskDone(t.id)} aria-label={done ? 'Reabrir' : 'Concluir'} className="task-check" data-done={done || undefined}>
                  {done && <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M4 12l5 5L20 6" /></svg>}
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

/** Uma aula com a barra do que o portal registrou e as partes expansíveis. */
function LessonRow({ lesson }) {
  const [open, setOpen] = useState(false)
  const parts = parseParts(lesson)
  let dur = 0, reg = 0
  for (const p of parts) { if (p.duracao_s) { dur += p.duracao_s; reg += Math.min(p.posicao_s || 0, p.duracao_s) } }
  const ratio = dur ? reg / dur : 0
  return (
    <div className="lesson-row">
      <PressableScale as="div" onClick={() => setOpen((o) => !o)} style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-sm)', background: 'none', border: 'none', width: '100%', textAlign: 'left' }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="t-bodyEmphasis" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{lesson.title}</div>
          <MetaLabel>{hoursLabel(reg)} / {hoursLabel(dur)} · {Math.round(ratio * 100)}%</MetaLabel>
        </div>
        <span className="tter" style={{ flexShrink: 0 }}>{open ? '▾' : '▸'}</span>
      </PressableScale>
      <div className="meter" data-met={ratio >= 0.95 ? '' : undefined} style={{ marginTop: 8 }}>
        <span style={{ width: `${Math.round(ratio * 100)}%` }} />
      </div>
      {open && (
        <ul className="lesson-parts">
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

/** Arquivos no R2, agrupados por tipo, com envio (botão + arrastar e soltar). */
function FilesSection({ discipline, files, onOpen, notify }) {
  const inputRef = useRef(null)
  const [over, setOver] = useState(false)
  const [busy, setBusy] = useState(false)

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

  const byKind = FILE_KINDS.map((k) => ({ ...k, items: files.filter((f) => f.kind === k.value) })).filter((g) => g.items.length)

  return (
    <>
      <div className="section-head">
        <h2 className="t-sectionTitle">Arquivos</h2>
        <PressableScale onClick={() => inputRef.current?.click()} className="chip" disabled={busy}>{busy ? 'Enviando…' : '+ Arquivo'}</PressableScale>
      </div>
      <input ref={inputRef} type="file" multiple hidden onChange={(e) => { send(e.target.files); e.target.value = '' }} />
      <div
        className="drop-zone"
        data-over={over || undefined}
        onDragOver={(e) => { e.preventDefault(); setOver(true) }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); send(e.dataTransfer.files) }}
        style={{ marginBottom: files.length ? 'var(--space-md)' : 'var(--space-lg)' }}
      >
        <span className="t-body tsec">Arraste PDFs, legendas (.vtt) e materiais aqui, ou toque em “+ Arquivo”.</span>
      </div>
      {byKind.map((g) => (
        <div key={g.value} style={{ marginBottom: 'var(--space-md)' }}>
          <MetaLabel>{g.label}</MetaLabel>
          <div className="card is-rows" style={{ marginTop: 6 }}>
            {g.items.map((f) => <FileRow key={f.id} file={f} onOpen={onOpen} notify={notify} />)}
          </div>
        </div>
      ))}
      {byKind.length > 0 && <div style={{ height: 'var(--space-md)' }} />}
    </>
  )
}

function FileRow({ file, onOpen, notify }) {
  const ext = (file.name.split('.').pop() || '').slice(0, 4)
  const viewable = /pdf|vtt|text|markdown|image/.test(file.mime)
  return (
    <div className="file-row">
      <span className="file-ext">{ext}</span>
      <PressableScale
        as="div"
        onClick={() => (viewable ? onOpen(file) : window.open(fileUrl(file.id), '_blank'))}
        style={{ flex: 1, minWidth: 0, background: 'none', border: 'none', textAlign: 'left' }}
      >
        <div className="t-body" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{file.name}</div>
        <MetaLabel>{sizeLabel(file.size)}</MetaLabel>
      </PressableScale>
      <a href={fileUrl(file.id, { download: true })} className="chip" style={{ textDecoration: 'none', flexShrink: 0 }} aria-label="Baixar">↓</a>
      <PressableScale
        onClick={() => { if (window.confirm(`Excluir ${file.name}?`)) { deleteDisciplineFile(file.id); notify?.('Arquivo excluído.') } }}
        className="chip" style={{ flexShrink: 0 }} aria-label="Excluir"
      >✕</PressableScale>
    </div>
  )
}

function sortTasks(a, b) {
  const ad = a.status === 'done' ? 1 : 0
  const bd = b.status === 'done' ? 1 : 0
  if (ad !== bd) return ad - bd
  return compareTasks(a, b)
}
