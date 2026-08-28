import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { db, getSetting, setSetting } from '../db/db.js'
import { weeklyGoalProgress } from '../lib/gamification.js'
import { formatDuration, relativeFromNow, localDayKey, currentWeekRange } from '../lib/time.js'
import { startSession, resumeSession, liveFocusSeconds } from '../db/repo.js'
import { api } from '../api/client.js'
import { useApp } from '../state/store.jsx'
import { Screen, ScrollArea, ScreenHeader, MetaLabel, PressableScale, EmptyState, Logo } from '../components/primitives.jsx'
import ProgressRing from '../components/ProgressRing.jsx'
import CategoryGlyph from '../components/CategoryGlyph.jsx'
import ContributionGraph from '../components/ContributionGraph.jsx'
import { dueCounts, todayStats, dailyLimit, DEFAULT_GOAL_ITEMS } from '../lib/review.js'
import { getReviewGoal } from '../db/review-repo.js'

function greeting() {
  const h = new Date().getHours()
  if (h < 6) return 'Boa madrugada'
  if (h < 12) return 'Bom dia'
  if (h < 19) return 'Boa tarde'
  return 'Boa noite'
}

/** Conta de 0 até `value` em ~700ms (suave, easeOut). Respeita reduced-motion. */
function useCountUp(value = 0) {
  const [n, setN] = useState(value)
  const ref = useRef(value)
  useEffect(() => {
    const from = ref.current
    const to = value || 0
    if (from === to) return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { ref.current = to; setN(to); return }
    const start = performance.now()
    const dur = 700
    let raf
    const tick = (t) => {
      const p = Math.min(1, (t - start) / dur)
      const eased = 1 - Math.pow(1 - p, 3)
      const cur = Math.round(from + (to - from) * eased)
      setN(cur)
      if (p < 1) raf = requestAnimationFrame(tick)
      else ref.current = to
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [value])
  return n
}

/** Cronômetro ao vivo da sessão ativa (à prova de refresh; só tica em `running`). */
function useLiveSeconds(session) {
  const [s, setS] = useState(() => liveFocusSeconds(session))
  useEffect(() => {
    setS(liveFocusSeconds(session))
    if (session?.status === 'running') {
      const t = setInterval(() => setS(liveFocusSeconds(session)), 1000)
      return () => clearInterval(t)
    }
  }, [session?.id, session?.status, session?.last_resumed_at, session?.focus_seconds])
  return s
}

const ICON_PATHS = {
  play: 'M7 4l13 8-13 8V4z',
  check: 'M4 12l5 5L20 6',
  plus: 'M12 5v14 M5 12h14'
}
function Icon({ name, size = 18, fill = false, style }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24"
      fill={fill ? 'currentColor' : 'none'} stroke={fill ? 'none' : 'currentColor'}
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" style={style} aria-hidden="true">
      <path d={ICON_PATHS[name]} />
    </svg>
  )
}

/**
 * Home — Direção 2 ("Painel"): duas colunas a partir do topo. À esquerda, a ação
 * ("Agora") + Semana + Recentes; à direita, "Seu ritmo" (streak + minutos +
 * constância). No mobile vira coluna única (Agora → Ritmo → Semana → Recentes).
 * Hierarquia: continuar/estudar agora no topo, "como vou indo" ao lado, histórico
 * embaixo. XP é reforço discreto (mono), nunca herói. CTA branco; degradê só nos
 * momentos especiais (anéis, orbe, "ao vivo").
 */
export default function Dashboard() {
  const { goSession, openNote, setTab, syncNow, syncing } = useApp()

  const courses = useLiveQuery(() => db.courses.filter((c) => !c.archived).toArray(), [])
  const game = useLiveQuery(() => db.gamification.get(1), [])
  const goals = useLiveQuery(() => weeklyGoalProgress(), [], [])
  const recent = useLiveQuery(
    () => db.study_sessions.orderBy('started_at').reverse().limit(6).toArray(),
    [], []
  )
  const allSessions = useLiveQuery(() => db.study_sessions.toArray(), [], [])
  const reviewItems = useLiveQuery(() => db.review_items.toArray(), [], [])
  const reviewLogs = useLiveQuery(() => db.review_logs.toArray(), [], [])
  const active = useLiveQuery(
    () => db.study_sessions.where('status').anyOf('running', 'paused').reverse().sortBy('started_at').then((r) => r[0] || null),
    [], undefined
  )
  // XP é reforço discreto (mono). Hook fica acima de qualquer early-return.
  const xp = useCountUp(game?.xp_total ?? 0)

  // Evita "flash de onboarding": espera os cursos carregarem.
  if (courses === undefined) {
    return <Screen><ScreenHeader kicker={greeting()} title={<Logo onSync={syncNow} syncing={syncing} />} /></Screen>
  }

  const courseById = Object.fromEntries(courses.map((c) => [c.id, c]))
  const todayKey = localDayKey()
  const { from, to } = currentWeekRange()

  // Minutos focados — hoje e na semana (sessões concluídas + tempo ao vivo de hoje).
  const completed = allSessions.filter((s) => s.status === 'completed' && s.ended_at)
  let secToday = completed
    .filter((s) => localDayKey(new Date(s.ended_at)) === todayKey)
    .reduce((a, s) => a + (s.focus_seconds || 0), 0)
  if (active && localDayKey(new Date(active.started_at)) === todayKey) secToday += liveFocusSeconds(active)
  const minsToday = Math.round(secToday / 60)
  const minsWeek = Math.round(
    completed.filter((s) => s.ended_at >= from && s.ended_at < to).reduce((a, s) => a + (s.focus_seconds || 0), 0) / 60
  )

  // Metas: contagem batida + meta mais atrasada (menor ratio entre as não-batidas).
  const metGoals = goals.filter((g) => g.met).length
  const notMet = goals.filter((g) => !g.met)
  const mostBehind = notMet.length ? notMet.reduce((a, b) => (a.ratio <= b.ratio ? a : b)) : null

  // Sugestão de curso: o da meta mais atrasada → senão o último estudado → senão o 1º.
  const lastStudied = recent[0] ? courseById[recent[0].course_id] : null
  const suggestion = (mostBehind && courses.find((c) => c.name === mostBehind.course)) || lastStudied || courses[0] || null

  // Ritmo: streak rumo à próxima marca (7 → 30).
  const streak = game?.streak_count ?? 0
  const nextBadge = streak < 7 ? 7 : 30
  const remaining = Math.max(0, nextBadge - streak)
  const streakRatio = Math.min(1, streak / nextBadge)

  const novo = courses.length === 0

  const minsRight = (
    <div style={{ textAlign: 'right' }}>
      <div className="t-bigNumber" style={{ fontSize: 24, lineHeight: '22px' }}>
        {minsToday}<span className="t-meta tter" style={{ marginLeft: 3 }}>min</span>
      </div>
      <div style={{ marginTop: 4 }}><MetaLabel>focados hoje</MetaLabel></div>
    </div>
  )

  return (
    <Screen>
      <ScreenHeader kicker={greeting()} title={<Logo onSync={syncNow} syncing={syncing} />} right={!novo ? minsRight : undefined} />
      <ScrollArea>
        {novo ? (
          <Onboarding onCreate={() => setTab('courses')} />
        ) : (
          <div className="dash-grid">
            <div style={{ gridArea: 'agora' }}>
              <Agora active={active} suggestion={suggestion} mostBehind={mostBehind}
                courses={courses} courseById={courseById} goSession={goSession} />
            </div>

            <div style={{ gridArea: 'ritmo', display: 'flex', flexDirection: 'column', gap: 'var(--space-lg)' }}>
              <Ritmo streak={streak} streakRatio={streakRatio} minsToday={minsToday}
                minsWeek={minsWeek} xp={xp} remaining={remaining} nextBadge={nextBadge} />
              <ContributionGraph sessions={allSessions} />
            </div>

            <div style={{ gridArea: 'semana', display: 'flex', flexDirection: 'column', gap: 'var(--space-lg)' }}>
              <RevisaoHoje items={reviewItems} logs={reviewLogs} onOpen={() => setTab('review')} />
              <Semana goals={goals} metGoals={metGoals} onDefine={() => setTab('courses')} />
              <ResumoSemana />
            </div>

            <div style={{ gridArea: 'recentes' }}>
              <Recentes recent={recent} courseById={courseById} openNote={openNote} />
            </div>
          </div>
        )}
      </ScrollArea>
    </Screen>
  )
}

/* ---------------- AGORA — barra de ação (continuar / retomar) ---------------- */
function Agora({ active, suggestion, mostBehind, courses, courseById, goSession }) {
  const liveSeconds = useLiveSeconds(active)

  async function quickStart(courseId) {
    await startSession(courseId)
    goSession()
  }
  async function onResume() {
    if (active?.status === 'paused') await resumeSession(active.id)
    goSession()
  }

  // Sessão em andamento → "Retomar".
  if (active) {
    const course = courseById[active.course_id]
    return (
      <section className="card" style={{ position: 'relative', overflow: 'hidden', padding: 'var(--space-md) var(--space-lg)', display: 'flex', alignItems: 'center', gap: 'var(--space-md)', flexWrap: 'wrap' }}>
        <div className="brand-orb" style={{ width: 180, height: 180, top: -90, left: -40, opacity: 0.22 }} />
        <span className="live-dot" style={{ position: 'relative' }} />
        <div style={{ position: 'relative', flex: '1 1 200px', minWidth: 0 }}>
          <MetaLabel color="var(--text-secondary)">{active.status === 'paused' ? 'Sessão pausada' : 'Em andamento'}</MetaLabel>
          <div className="t-cardTitle" style={{ marginTop: 2, display: 'flex', alignItems: 'center', gap: 8 }}>
            <CategoryGlyph shape={course?.shape ?? 'dot'} size={17} active />
            <span style={{ minWidth: 0, overflowWrap: 'break-word' }}>{course?.name ?? 'Sessão'}</span>
          </div>
        </div>
        <div className="t-bigNumber brand-text" style={{ position: 'relative', fontSize: 30 }}>{formatDuration(liveSeconds)}</div>
        <div style={{ position: 'relative', display: 'flex', gap: 'var(--space-sm)' }}>
          <PressableScale onClick={onResume} className="btn btn-grad" style={{ padding: '12px 20px' }}><Icon name="play" size={15} fill /> Retomar</PressableScale>
          <PressableScale onClick={goSession} className="btn btn-ghost" aria-label="Concluir" style={{ padding: '12px 16px' }}><Icon name="check" size={15} /></PressableScale>
        </div>
      </section>
    )
  }

  // Sem sessão → "Continuar" + sugestão + atalhos de curso.
  return (
    <section className="card" style={{ padding: 'var(--space-md) var(--space-lg)', display: 'flex', alignItems: 'center', gap: 'var(--space-md)', flexWrap: 'wrap' }}>
      <div style={{ flex: '1 1 220px', minWidth: 0 }}>
        <MetaLabel color="var(--text-secondary)">Continuar</MetaLabel>
        <div className="t-cardTitle" style={{ marginTop: 3, overflowWrap: 'break-word' }}>
          {suggestion?.name ?? 'Pronto pra focar?'}
          {mostBehind && (
            <span className="tter" style={{ fontWeight: 400, fontSize: 13 }}>
              {' · '}{mostBehind.progress}/{mostBehind.target} {mostBehind.kind === 'minutes_per_week' ? 'min' : 'sess'} esta semana
            </span>
          )}
        </div>
      </div>
      <div style={{ display: 'flex', gap: 'var(--space-sm)', alignItems: 'center' }}>
        {courses.slice(0, 2).map((c) => (
          <PressableScale key={c.id} onClick={() => quickStart(c.id)} className="chip" title={`Iniciar · ${c.name}`} style={{ padding: '8px 10px' }}>
            <CategoryGlyph shape={c.shape} size={15} />
          </PressableScale>
        ))}
        <PressableScale onClick={goSession} className="btn btn-primary" style={{ padding: '13px 22px' }}>
          <Icon name="play" size={16} fill /> Iniciar sessão
        </PressableScale>
      </div>
    </section>
  )
}

/* ---------------- RITMO — streak + minutos + XP discreto ---------------- */
function StatPair({ value, unit, label }) {
  return (
    <div>
      <div className="t-bigNumber" style={{ fontSize: 34, lineHeight: '32px' }}>
        {value}<span className="t-meta tter" style={{ marginLeft: 4 }}>{unit}</span>
      </div>
      <div style={{ marginTop: 4 }}><MetaLabel>{label}</MetaLabel></div>
    </div>
  )
}

function Ritmo({ streak, streakRatio, minsToday, minsWeek, xp, remaining, nextBadge }) {
  return (
    <section className="card" style={{ padding: 'var(--space-lg)' }}>
      <h2 className="t-sectionTitle" style={{ margin: '0 0 var(--space-md)' }}>Seu ritmo</h2>
      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-lg)', marginBottom: 'var(--space-md)' }}>
        <div style={{ textAlign: 'center', flexShrink: 0 }}>
          <ProgressRing ratio={streakRatio} size={86} stroke={7}>
            <div style={{ textAlign: 'center' }}>
              <div className="t-bigNumber" style={{ fontSize: 30, lineHeight: '26px' }}>{streak}</div>
              <MetaLabel style={{ fontSize: 8 }}>dias</MetaLabel>
            </div>
          </ProgressRing>
          <div style={{ marginTop: 8 }}><MetaLabel>dias seguidos</MetaLabel></div>
        </div>
        {/* Estatísticas ocupam o resto da largura (some o espaço vazio à direita). */}
        <div style={{ flex: 1, display: 'flex', justifyContent: 'space-around', gap: 'var(--space-md)', flexWrap: 'wrap' }}>
          <StatPair value={minsToday} unit="min" label="hoje" />
          <StatPair value={minsWeek} unit="min" label="na semana" />
        </div>
      </div>
      <hr className="divider" />
      <div className="t-meta tter" style={{ display: 'flex', justifyContent: 'space-between', gap: 'var(--space-sm)', marginTop: 'var(--space-md)' }}>
        <span>{xp.toLocaleString('pt-BR')} XP</span>
        <span>{remaining > 0 ? `FALTAM ${remaining} DIAS · MARCA ${nextBadge}` : `MARCA ${nextBadge} BATIDA`}</span>
      </div>
    </section>
  )
}

/* ---------------- SEMANA — anéis de meta por curso (sem contador duplicado no topo) ---------------- */
function Semana({ goals, metGoals, onDefine }) {
  if (!goals.length) {
    return (
      <section>
        <h2 className="t-sectionTitle" style={{ margin: '0 0 var(--space-sm)' }}>Semana</h2>
        <div className="card" style={{ padding: 'var(--space-lg)', textAlign: 'center' }}>
          <p className="t-body tsec" style={{ margin: '0 0 var(--space-md)' }}>Defina metas por curso pra acompanhar seu foco semanal.</p>
          <PressableScale onClick={onDefine} className="btn btn-ghost" style={{ margin: '0 auto' }}><Icon name="plus" size={16} /> Definir metas</PressableScale>
        </div>
      </section>
    )
  }
  return (
    <section>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 'var(--space-sm)' }}>
        <h2 className="t-sectionTitle" style={{ margin: 0 }}>Semana</h2>
        <MetaLabel>{metGoals}/{goals.length} batidas</MetaLabel>
      </div>
      <div className="week-grid">
        {goals.map((g, idx) => (
          <div key={g.goal_id} className="card rise" style={{ padding: 'var(--space-md)', textAlign: 'center', animationDelay: `${idx * 40}ms` }}>
            <div style={{ display: 'grid', placeItems: 'center' }}>
              <ProgressRing ratio={g.ratio} size={66} stroke={6}>
                <CategoryGlyph shape={g.shape} size={20} active={g.met} />
              </ProgressRing>
            </div>
            <div className="t-bodyEmphasis" style={{ marginTop: 'var(--space-sm)', overflowWrap: 'break-word' }}>{g.course}</div>
            <MetaLabel>{g.progress}/{g.target} {g.kind === 'minutes_per_week' ? 'MIN' : 'SESS'}</MetaLabel>
          </div>
        ))}
      </div>
    </section>
  )
}

/* ---------------- REVISÃO — a meta diária, no painel de hoje ----------------
 * O sistema de revisão só funciona se for lembrado TODO dia; por isso ele aparece
 * na Home e não só na própria aba. Some quando não há material nenhum, para não
 * poluir o painel de quem ainda não gerou questões. */
function RevisaoHoje({ items, logs, onOpen }) {
  const [goal, setGoal] = useState(DEFAULT_GOAL_ITEMS)
  useEffect(() => { getReviewGoal().then(setGoal) }, [])

  if (!items?.length) return null

  const counts = dueCounts(items)
  const today = todayStats(logs, goal)
  // A fila de HOJE (meta menos o já feito), não o acervo vencido — ver Review.jsx.
  const sessionSize = Math.min(counts.due, dailyLimit(goal, today.count))

  return (
    <section>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 'var(--space-sm)' }}>
        <h2 className="t-sectionTitle" style={{ margin: 0 }}>Revisão de hoje</h2>
        <MetaLabel>{today.met ? 'META BATIDA' : `${today.count}/${goal} ITENS`}</MetaLabel>
      </div>
      <PressableScale
        as="div"
        onClick={onOpen}
        className="card interactive"
        style={{ padding: 'var(--space-md) var(--space-lg)', display: 'flex', alignItems: 'center', gap: 'var(--space-md)' }}
      >
        <ProgressRing ratio={today.ratio} size={60} stroke={6}>
          <span className="t-bigNumber" style={{ fontSize: 19, lineHeight: '18px' }}>{sessionSize}</span>
        </ProgressRing>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="t-bodyEmphasis">
            {sessionSize
              ? today.met
                ? `Meta batida — mais ${sessionSize} se quiser`
                : `${sessionSize} ${sessionSize === 1 ? 'item na fila de hoje' : 'itens na fila de hoje'}`
              : today.met ? 'Tudo em dia' : 'Nada vencendo agora'}
          </div>
          <MetaLabel>
            {sessionSize
              ? `${today.count} respondidos hoje · ${today.minutes} min · ${counts.total} no acervo`
              : `${counts.total} ${counts.total === 1 ? 'item no acervo' : 'itens no acervo'}`}
          </MetaLabel>
        </div>
        <span className="tter" style={{ fontSize: 18, flexShrink: 0 }}>›</span>
      </PressableScale>
    </section>
  )
}

/* ---------------- RECENTES — "Continue de onde parou" ---------------- */
function Recentes({ recent, courseById, openNote }) {
  return (
    <section>
      <h2 className="t-sectionTitle" style={{ margin: '0 0 var(--space-sm)' }}>Continue de onde parou</h2>
      {recent.length === 0 ? (
        <EmptyState glyph={<CategoryGlyph shape="circle" size={32} />}>
          Nenhuma sessão ainda — comece pela próxima aula.
        </EmptyState>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 'var(--space-sm)' }}>
          {recent.map((s, idx) => {
            const course = courseById[s.course_id]
            return (
              <PressableScale
                as="div"
                key={s.id}
                onClick={() => s.note_id && openNote(s.note_id)}
                className="card interactive rise"
                style={{ padding: 'var(--space-md)', display: 'flex', alignItems: 'center', gap: 'var(--space-md)', animationDelay: `${idx * 40}ms`, cursor: s.note_id ? 'pointer' : 'default' }}
              >
                <div style={{ width: 40, height: 40, borderRadius: 'var(--radius-md)', background: 'var(--accent-subtle)', display: 'grid', placeItems: 'center', flexShrink: 0 }}>
                  <CategoryGlyph shape={course?.shape ?? 'dot'} size={20} />
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="t-bodyEmphasis" style={{ overflowWrap: 'break-word' }}>{course?.name ?? 'Sessão'}</div>
                  <MetaLabel>{relativeFromNow(s.started_at)} · {statusLabel(s.status)}</MetaLabel>
                </div>
                <span className="t-meta tter" style={{ flexShrink: 0 }}>{formatDuration(s.focus_seconds)}</span>
              </PressableScale>
            )
          })}
        </div>
      )}
    </section>
  )
}

/* ---------------- RESUMO POR IA — "seus últimos estudos" ----------------
 * Resume as últimas notas salvas (não mais limitado pela semana corrente). */
const RECENT_NOTES_COUNT = 6
function ResumoSemana() {
  const [summary, setSummary] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  // Carrega o resumo em cache (vale enquanto as últimas notas forem as mesmas).
  useEffect(() => {
    let alive = true
    getSetting('recent_summary', null).then((v) => {
      if (alive) setSummary(v && v.text ? v.text : null)
    })
    return () => { alive = false }
  }, [])

  async function generate() {
    setBusy(true); setError('')
    try {
      const recent = await db.notes.orderBy('updated_at').reverse().limit(RECENT_NOTES_COUNT).toArray()
      if (!recent.length) { setError('Você ainda não tem anotações para resumir.'); return }
      const payload = recent.map((n) => ({ title: n.title, text: n.enriched_text || n.original_text }))
      const { summary: text } = await api.weeklySummary(payload)
      setSummary(text)
      await setSetting('recent_summary', { ids: recent.map((n) => n.id), text })
    } catch (e) {
      setError('Não foi possível gerar agora. ' + e.message)
    } finally { setBusy(false) }
  }

  return (
    <section className="card" style={{ padding: 'var(--space-lg)' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 'var(--space-sm)', marginBottom: 'var(--space-sm)' }}>
        <h2 className="t-sectionTitle" style={{ margin: 0 }}>Seus últimos estudos</h2>
        {summary && (
          <PressableScale onClick={generate} className="chip" disabled={busy} style={{ flexShrink: 0 }}>
            {busy ? 'Gerando…' : 'Atualizar'}
          </PressableScale>
        )}
      </div>

      {error && <p className="t-meta uppercase tsec" style={{ margin: '0 0 var(--space-sm)' }}>{error}</p>}

      {summary ? (
        <div className="md-body"><ReactMarkdown remarkPlugins={[remarkGfm]}>{summary}</ReactMarkdown></div>
      ) : (
        <>
          <p className="t-body tsec" style={{ margin: '0 0 var(--space-md)' }}>
            Um resumo por IA das suas últimas anotações — o que você andou estudando.
          </p>
          <PressableScale onClick={generate} className="btn btn-ghost" disabled={busy} style={{ margin: '0 auto' }}>
            {busy ? 'Gerando…' : 'Gerar resumo dos últimos estudos'}
          </PressableScale>
        </>
      )}
    </section>
  )
}

/* ---------------- ONBOARDING — novo usuário (1 passo) ---------------- */
function Onboarding({ onCreate }) {
  return (
    <div style={{ maxWidth: 560, margin: '4vh auto 0' }}>
      <section className="card" style={{ position: 'relative', overflow: 'hidden', padding: 'var(--space-xl)', textAlign: 'center' }}>
        <div className="brand-orb" style={{ width: 280, height: 280, top: -120, right: -60 }} />
        <div style={{ position: 'relative' }}>
          <div style={{ display: 'grid', placeItems: 'center', marginBottom: 'var(--space-md)' }}>
            <ProgressRing ratio={0.001} size={64} stroke={6}><Icon name="plus" size={26} /></ProgressRing>
          </div>
          <h2 className="t-screenTitle" style={{ marginBottom: 'var(--space-sm)' }}>Comece pelo primeiro curso</h2>
          <p className="t-body tsec" style={{ maxWidth: 360, margin: '0 auto var(--space-lg)' }}>
            Crie um curso pra organizar sessões, metas e notas. Leva 30 segundos.
          </p>
          <PressableScale onClick={onCreate} className="btn btn-grad" style={{ padding: '14px 26px', fontSize: 16 }}>
            <Icon name="plus" size={18} /> Criar primeiro curso
          </PressableScale>
        </div>
      </section>
    </div>
  )
}

function statusLabel(s) {
  return s === 'completed' ? 'CONCLUÍDA' : s === 'running' ? 'EM ANDAMENTO' : 'PAUSADA'
}
