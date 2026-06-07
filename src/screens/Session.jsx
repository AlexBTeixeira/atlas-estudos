import { useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, getSetting, setSetting } from '../db/db.js'
import { handleImagePaste, placeholderIds } from '../lib/images.js'
import {
  startSession, pauseSession, resumeSession, completeSession, discardSession,
  liveFocusSeconds, saveNote
} from '../db/repo.js'
import { onSessionCompleted } from '../lib/gamification.js'
import { formatDuration } from '../lib/time.js'
import {
  POMODORO_PRESETS, primeAudio, ensureNotifyPermission, fireAlert, stopFlash
} from '../lib/pomodoro.js'
import { useApp } from '../state/store.jsx'
import { Screen, ScrollArea, ScreenHeader, MetaLabel, PressableScale, EmptyState } from '../components/primitives.jsx'
import CategoryGlyph from '../components/CategoryGlyph.jsx'

export default function Session() {
  const { celebrate, openNote, notify } = useApp()
  // Sessão ativa = running ou paused (sobrevive a refresh: persistida no IndexedDB).
  const active = useLiveQuery(
    () => db.study_sessions.where('status').anyOf('running', 'paused').reverse().sortBy('started_at').then((r) => r[0] || null),
    [], undefined
  )
  const courses = useLiveQuery(() => db.courses.filter((c) => !c.archived).toArray(), [], [])

  if (active === undefined) return <Screen><ScreenHeader title="Sessão" /></Screen>
  return active ? (
    <ActiveSession session={active} celebrate={celebrate} openNote={openNote} notify={notify} />
  ) : (
    <StartSession courses={courses} />
  )
}

/* ---------------- Sem sessão: escolher curso, pomodoro e iniciar ---------------- */
function StartSession({ courses }) {
  const [selected, setSelected] = useState(null)
  const [pomo, setPomo] = useState('off')
  useEffect(() => { if (!selected && courses?.length) setSelected(courses[0].id) }, [courses, selected])
  useEffect(() => { getSetting('pomodoro_id', 'off').then((v) => setPomo(v || 'off')) }, [])

  async function begin() {
    if (!selected) return
    primeAudio() // habilita o áudio dentro do gesto do clique (necessário p/ tocar depois)
    await setSetting('pomodoro_id', pomo) // lembra a última escolha para a próxima sessão
    if (pomo !== 'off') ensureNotifyPermission() // pede permissão p/ avisos com a aba em background
    startSession(selected, null, pomo)
  }

  return (
    <Screen>
      <ScreenHeader kicker="Foco" title="Sessão" />
      <ScrollArea>
        {(courses?.length ?? 0) === 0 ? (
          <EmptyState glyph={<CategoryGlyph shape="circle" size={34} />}>
            Crie um curso antes de iniciar uma sessão.
          </EmptyState>
        ) : (
          <>
            <MetaLabel>Vincular a</MetaLabel>
            <div style={{ display: 'flex', gap: 'var(--space-xs)', flexWrap: 'wrap', margin: '8px 0 var(--space-lg)' }}>
              {courses.map((c) => (
                <PressableScale key={c.id} onClick={() => setSelected(c.id)} className="chip chip-wrap" data-active={selected === c.id}>
                  <CategoryGlyph shape={c.shape} size={16} active={selected === c.id} /> {c.name}
                </PressableScale>
              ))}
            </div>

            <MetaLabel>Pomodoro</MetaLabel>
            <div style={{ display: 'flex', gap: 'var(--space-xs)', flexWrap: 'wrap', margin: '8px 0 var(--space-xl)' }}>
              {POMODORO_PRESETS.map((p) => (
                <PressableScale key={p.id} onClick={() => setPomo(p.id)} className="chip" data-active={pomo === p.id}>
                  {p.label}
                </PressableScale>
              ))}
            </div>

            <div className="t-bigNumber" style={{ fontSize: 72, lineHeight: '72px', textAlign: 'center', margin: 'var(--space-lg) 0 var(--space-xl)' }}>00:00</div>
            <PressableScale
              onClick={begin}
              className="btn btn-primary btn-block"
              style={{ padding: 16, fontSize: 16 }}
            >
              Iniciar
            </PressableScale>
          </>
        )}
      </ScrollArea>
    </Screen>
  )
}

/* ---------------- Sessão ativa: cronômetro + pomodoro + captura ---------------- */
function ActiveSession({ session, celebrate, openNote, notify }) {
  const course = useLiveQuery(() => db.courses.get(session.course_id), [session.course_id])
  const [seconds, setSeconds] = useState(() => liveFocusSeconds(session))
  const [text, setText] = useState('')
  const noteIdRef = useRef(session.note_id || null)
  const loadedFor = useRef(null)
  const saveTimer = useRef(null)
  const intervalRef = useRef(null)
  const editorRef = useRef(null)
  const caretRef = useRef(null)
  const [pasteError, setPasteError] = useState('')
  const [interval, setIntervalPref] = useState(3000)

  // Pomodoro: config vem da própria sessão (escolhida ao iniciar). null = desligado.
  const preset = POMODORO_PRESETS.find((p) => p.id === session.pomodoro)
  const pomo = preset && preset.work > 0 ? { work: preset.work, brk: preset.brk } : null
  const [breakLeft, setBreakLeft] = useState(null) // segundos restantes da pausa (null = sem pausa)
  const blocksDone = useRef(0) // nº de blocos de foco já alertados (à prova de refresh)
  const breakTimer = useRef(null)

  useEffect(() => { getSetting('auto_save_interval', 3000).then((v) => setIntervalPref(Number(v) || 3000)) }, [])

  // Inicializa blocos de foco já cumpridos (à prova de refresh: não re-alerta blocos passados).
  useEffect(() => {
    blocksDone.current = pomo ? Math.floor(liveFocusSeconds(session) / (pomo.work * 60)) : 0
  }, [session.id])

  // Carrega o texto da nota vinculada (uma vez por sessão).
  useEffect(() => {
    if (loadedFor.current === session.id) return
    loadedFor.current = session.id
    noteIdRef.current = session.note_id || null
    if (session.note_id) db.notes.get(session.note_id).then((n) => n && setText(n.original_text || ''))
  }, [session.id, session.note_id])

  // Tick do cronômetro (recomputa de started/last_resumed → à prova de refresh).
  useEffect(() => {
    clearInterval(intervalRef.current)
    setSeconds(liveFocusSeconds(session))
    if (session.status === 'running') {
      intervalRef.current = setInterval(() => setSeconds(liveFocusSeconds(session)), 1000)
    }
    return () => clearInterval(intervalRef.current)
  }, [session.status, session.last_resumed_at, session.focus_seconds, session.id])

  // Pomodoro: ao cruzar o fim de um bloco de foco, alerta + pausa + inicia a pausa.
  useEffect(() => {
    if (!pomo || breakLeft != null || session.status !== 'running') return
    const workSec = pomo.work * 60
    if (seconds > 0 && seconds >= (blocksDone.current + 1) * workSec) {
      blocksDone.current += 1
      fireAlert('Hora da pausa', `Bloco de ${pomo.work} min concluído. Respire por ${pomo.brk} min.`)
      pauseSession(session.id) // congela o foco durante a pausa
      setBreakLeft(pomo.brk * 60)
    }
  }, [seconds, session.pomodoro, breakLeft, session.status, session.id])

  // Contagem regressiva da pausa (decrementa até 0; o fim é tratado no efeito abaixo).
  useEffect(() => {
    if (breakLeft == null) return
    clearInterval(breakTimer.current)
    breakTimer.current = setInterval(() => {
      setBreakLeft((v) => (v == null ? null : Math.max(0, v - 1)))
    }, 1000)
    return () => clearInterval(breakTimer.current)
  }, [breakLeft != null])

  // Fim da pausa: alerta e retoma o foco automaticamente.
  useEffect(() => {
    if (breakLeft === 0) endBreak(true)
  }, [breakLeft])

  function endBreak(ring) {
    clearInterval(breakTimer.current)
    if (ring) fireAlert('Fim da pausa', 'Volte ao foco — bom estudo.')
    setBreakLeft(null)
    resumeSession(session.id)
  }

  // Limpa o piscar do título ao sair da tela.
  useEffect(() => () => stopFlash(), [])

  // Restaura o cursor após colar uma imagem (o React reescreve o value do textarea).
  useEffect(() => {
    if (caretRef.current == null || !editorRef.current) return
    const pos = caretRef.current
    caretRef.current = null
    editorRef.current.focus()
    try { editorRef.current.setSelectionRange(pos, pos) } catch {}
  }, [text])

  function onPaste(e) {
    setPasteError('')
    handleImagePaste(e, {
      noteId: noteIdRef.current,
      textarea: editorRef.current,
      value: text,
      onInsert: ({ next, caret }) => { caretRef.current = caret; onType(next) },
      onError: setPasteError
    })
  }

  // Autosave local da captura (cria a nota na primeira digitação).
  function onType(value) {
    setText(value)
    clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(async () => {
      const note = await saveNote({
        id: noteIdRef.current,
        original_text: value,
        course_id: session.course_id,
        title: noteIdRef.current ? undefined : firstLineTitle(value)
      })
      if (!noteIdRef.current) {
        noteIdRef.current = note.id
        // vincula a nota à sessão
        await db.study_sessions.update(session.id, { note_id: note.id })
      }
    }, interval)
  }

  async function onComplete() {
    clearTimeout(saveTimer.current)
    clearInterval(breakTimer.current)
    stopFlash()
    if (noteIdRef.current && text) await saveNote({ id: noteIdRef.current, original_text: text, course_id: session.course_id })
    const done = await completeSession(session.id, noteIdRef.current)
    const { xpGained, achievements } = await onSessionCompleted(done)
    celebrate(achievements)
    // microcópia "+N XP. Bom foco."
    const noteId = noteIdRef.current
    setTimeout(() => { if (noteId) openNote(noteId) }, 250)
    notify(`+${xpGained} XP. Bom foco.`)
  }

  async function onDiscard() {
    if (!window.confirm('Descartar esta sessão? O tempo focado não será contado. Sua nota é mantida em Notas.')) return
    clearTimeout(saveTimer.current)
    clearInterval(breakTimer.current)
    stopFlash()
    await discardSession(session.id)
    notify('Sessão descartada.')
  }

  const running = session.status === 'running'

  // Vista de pausa do pomodoro (substitui os controles enquanto durar).
  if (breakLeft != null) {
    return (
      <Screen>
        <ScreenHeader kicker="Pausa" title={course?.name ?? 'Sessão'}
          right={<CategoryGlyph shape={course?.shape ?? 'dot'} size={24} />} />
        <ScrollArea>
          <div style={{ textAlign: 'center', margin: 'var(--space-xxl) 0 var(--space-xl)' }}>
            <div style={{ display: 'grid', placeItems: 'center', marginBottom: 'var(--space-lg)' }}>
              <div className="brand-orb" style={{ width: 160, height: 160, position: 'relative', opacity: 0.18 }} />
            </div>
            <MetaLabel color="var(--brand-fallback)">INTERVALO</MetaLabel>
            <div className="t-bigNumber brand-text" style={{ fontSize: 84, lineHeight: '84px', marginTop: 8 }}>{formatDuration(breakLeft)}</div>
            <p className="t-body tsec" style={{ marginTop: 'var(--space-md)' }}>Levante, respire, hidrate. O foco recomeça sozinho.</p>
          </div>
          <PressableScale onClick={() => endBreak(false)} className="btn btn-primary btn-block">
            Pular pausa e voltar ao foco
          </PressableScale>
        </ScrollArea>
      </Screen>
    )
  }

  return (
    <Screen>
      <ScreenHeader
        kicker="Em foco"
        title={course?.name ?? 'Sessão'}
        right={<CategoryGlyph shape={course?.shape ?? 'dot'} size={24} />}
      />
      <ScrollArea>
        {/* Cronômetro grande (Bricolage bigNumber) */}
        <div style={{ textAlign: 'center', margin: 'var(--space-md) 0 var(--space-xl)' }}>
          <div className="t-bigNumber" style={{ fontSize: 84, lineHeight: '84px' }}>{formatDuration(seconds)}</div>
          <div style={{ marginTop: 8 }}>
            <MetaLabel color={running ? 'var(--brand-fallback)' : 'var(--text-tertiary)'}>
              {running ? '● GRAVANDO FOCO' : '❚❚ PAUSADO'}
              {pomo ? ` · POMODORO ${pomo.work}/${pomo.brk}` : ''}
            </MetaLabel>
          </div>
        </div>

        {/* Controles */}
        <div style={{ display: 'flex', gap: 'var(--space-sm)', marginBottom: 'var(--space-sm)' }}>
          {running ? (
            <PressableScale onClick={() => pauseSession(session.id)} className="btn btn-ghost" style={{ flex: 1 }}>Pausar</PressableScale>
          ) : (
            <PressableScale onClick={() => resumeSession(session.id)} className="btn btn-ghost" style={{ flex: 1 }}>Retomar</PressableScale>
          )}
          <PressableScale onClick={onComplete} className="btn btn-primary" style={{ flex: 1 }}>Concluir</PressableScale>
        </div>
        <PressableScale onClick={onDiscard} className="btn btn-ghost btn-block" style={{ marginBottom: 'var(--space-lg)', color: 'var(--text-secondary)' }}>
          Descartar sessão
        </PressableScale>

        {/* Editor de captura embutido */}
        <MetaLabel>Anotações da aula</MetaLabel>
        <textarea
          ref={editorRef}
          value={text}
          onChange={(e) => onType(e.target.value)}
          onPaste={onPaste}
          placeholder="Escreva durante a aula — salva sozinho, funciona offline. Cole imagens com Ctrl+V."
          style={{
            width: '100%', minHeight: 280, marginTop: 8, resize: 'vertical',
            padding: 'var(--space-md)', fontSize: 15, lineHeight: '23px',
            background: 'var(--surface)', color: 'var(--text)',
            border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', outline: 'none'
          }}
        />
        <SessionImageStrip text={text} />
        {pasteError && <div style={{ marginTop: 8 }}><MetaLabel color="var(--text-secondary)">{pasteError}</MetaLabel></div>}
        <div style={{ marginTop: 8 }}><MetaLabel>Autosave a cada {Math.round(interval / 1000)}s · cole imagens com Ctrl+V</MetaLabel></div>
      </ScrollArea>
    </Screen>
  )
}

/** Miniaturas das imagens coladas presentes na captura. */
function SessionImageStrip({ text }) {
  const ids = useMemo(() => [...new Set(placeholderIds(text))], [text])
  const key = ids.join(',')
  const imgs = useLiveQuery(() => (ids.length ? db.note_images.bulkGet(ids) : Promise.resolve([])), [key], [])
  const list = (imgs || []).filter(Boolean)
  if (!list.length) return null
  return (
    <div style={{ display: 'flex', gap: 'var(--space-xs)', flexWrap: 'wrap', marginTop: 'var(--space-sm)' }}>
      {list.map((im) => (
        <img
          key={im.id} src={im.data} alt={im.alt || 'imagem'}
          style={{ width: 56, height: 56, objectFit: 'cover', borderRadius: 'var(--radius-md)', border: '1px solid var(--border)' }}
        />
      ))}
    </div>
  )
}

function firstLineTitle(text) {
  // Ignora linhas que são só imagem (placeholder ![...]({{...}})) ao derivar o título.
  const line = (text || '').split('\n').find((l) => l.trim() && !/^!\[.*\]\(.*\)\s*$/.test(l.trim()))
  return line ? line.trim().slice(0, 60) : 'Sem título'
}
