import { useEffect, useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db.js'
import { getReviewGoal, setReviewGoal } from '../db/review-repo.js'
import {
  buildQueue, dueCounts, todayStats, reviewStreak, forecast, dailyLimit, daysToClear,
  accuracyHistory, accuracySummary, buildTopics,
  DEFAULT_GOAL_ITEMS, GOAL_PRESETS, KIND_LABEL, isWeak
} from '../lib/review.js'
import { localDayKey } from '../lib/time.js'
import { useApp } from '../state/store.jsx'
import { Screen, ScrollArea, ScreenHeader, MetaLabel, PressableScale } from '../components/primitives.jsx'
import ProgressRing from '../components/ProgressRing.jsx'
import CategoryGlyph from '../components/CategoryGlyph.jsx'
import Sheet from '../components/Sheet.jsx'
import ReviewPlayer from '../components/ReviewPlayer.jsx'
import ReviewBackfill from '../components/ReviewBackfill.jsx'

const KIND_FILTERS = [
  { key: null, label: 'Tudo' },
  { key: 'question', label: 'Questões' },
  { key: 'flashcard', label: 'Flashcards' }
]

/**
 * Revisão — a tela da meta diária.
 *
 * A meta daqui é DIÁRIA e em ITENS (default 40), separada das metas semanais
 * por curso: estudar conteúdo novo e revisar o antigo são hábitos diferentes e
 * competem entre si; misturar os dois num contador só esconde quando a revisão
 * está sendo abandonada.
 *
 * O painel mostra a FILA DE HOJE (do tamanho da meta), não o baralho vencido:
 * anunciar "564 para hoje" só porque o backfill criou tudo no mesmo dia é
 * verdade técnica e mentira prática — ninguém revisa 564 itens. O acervo aparece
 * mais abaixo, rotulado como acervo, com a estimativa de quantos dias ele leva
 * no ritmo escolhido. O TEMPO continua sendo medido: ele vira sessão de estudo
 * (XP, streak e metas semanais do curso) ao fim de cada rodada.
 *
 * A tela é um painel enquanto não se está revisando; ao começar, o `ReviewPlayer`
 * toma a área inteira (modo de foco, sem navegação disputando atenção).
 */
export default function Review() {
  const { celebrate, notify, openNote, setTab } = useApp()
  const todayKey = localDayKey()

  const items = useLiveQuery(() => db.review_items.toArray(), [], [])
  const logs = useLiveQuery(() => db.review_logs.toArray(), [], [])
  const courses = useLiveQuery(() => db.courses.filter((c) => !c.archived).toArray(), [], [])
  // Só id/tags: o assunto vem das tags da nota, e trazer o texto inteiro de
  // centenas de notas para montar chips seria carregar megabytes à toa.
  const notes = useLiveQuery(
    () => db.notes.toArray().then((rows) => rows.map((n) => ({ id: n.id, tags: n.tags }))),
    [], []
  )
  const courseById = useMemo(() => Object.fromEntries((courses || []).map((c) => [c.id, c])), [courses])

  const [goal, setGoal] = useState(DEFAULT_GOAL_ITEMS)
  const [goalOpen, setGoalOpen] = useState(false)
  const [courseFilter, setCourseFilter] = useState(null)
  const [kindFilter, setKindFilter] = useState(null)
  const [topicFilter, setTopicFilter] = useState(null) // chave do assunto (tags da nota)
  const [allTopics, setAllTopics] = useState(false)     // "ver todos" na lista de assuntos
  const [session, setSession] = useState(null) // fila congelada da sessão em andamento

  useEffect(() => { getReviewGoal().then(setGoal) }, [])

  const today = useMemo(() => todayStats(logs, goal, todayKey), [logs, goal, todayKey])
  const streak = useMemo(() => reviewStreak(logs, goal, todayKey), [logs, goal, todayKey])

  // Assuntos: tags das notas agrupadas por radical (ver `buildTopics`).
  const topics = useMemo(() => buildTopics(notes, items), [notes, items])
  const topic = useMemo(() => topics.find((t) => t.key === topicFilter) || null, [topics, topicFilter])
  // O assunto escolhido pode sumir (nota reetiquetada): solta o filtro em vez de
  // deixar a tela vazia com um chip que não existe mais.
  useEffect(() => {
    if (topicFilter && !topics.some((t) => t.key === topicFilter)) setTopicFilter(null)
  }, [topics, topicFilter])

  // Contagens do filtro atual (o que o botão "Revisar agora" vai puxar).
  const scoped = useMemo(
    () => items.filter((i) =>
      (!courseFilter || i.course_id === courseFilter) &&
      (!kindFilter || i.kind === kindFilter) &&
      (!topic || topic.noteIds.has(i.note_id))
    ),
    [items, courseFilter, kindFilter, topic]
  )
  const counts = useMemo(() => dueCounts(scoped, todayKey), [scoped, todayKey])
  // Composição do baralho filtrado (todos os itens, não só os que vencem hoje).
  const deck = useMemo(() => ({
    questions: scoped.filter((i) => i.kind === 'question' && !i.suspended).length,
    flashcards: scoped.filter((i) => i.kind === 'flashcard' && !i.suspended).length
  }), [scoped])
  const next14 = useMemo(() => forecast(items, 14, todayKey, goal), [items, todayKey, goal])

  /**
   * Tamanho da sessão que o botão vai abrir: o que falta da meta, limitado pelo
   * que existe vencido. É este número que aparece no botão — não `counts.due`,
   * que é o acervo esperando e assusta sem informar.
   */
  const sessionSize = Math.min(counts.due, dailyLimit(goal, today.count))
  const diasParaVerTudo = daysToClear(counts.novos, goal)

  // Cursos que de fato têm itens (não adianta filtrar por curso sem material).
  const courseChips = useMemo(() => {
    const ids = new Set(items.map((i) => i.course_id).filter(Boolean))
    return (courses || []).filter((c) => ids.has(c.id))
  }, [items, courses])

  const weakest = useMemo(
    () => scoped.filter(isWeak).sort((a, b) => (b.lapses || 0) - (a.lapses || 0)).slice(0, 5),
    [scoped]
  )

  /**
   * Histórico do índice de acerto — segue os MESMOS filtros do resto da tela.
   * O log guarda curso, nota e tipo, então "acerto em Estatística" e "acerto em
   * modelagem de dados" são perguntas que os dados já respondem; o número global
   * sozinho esconde a matéria específica em que a pessoa está patinando.
   */
  const scopedLogs = useMemo(
    () => (logs || []).filter((l) =>
      (!courseFilter || l.course_id === courseFilter) &&
      (!kindFilter || l.kind === kindFilter) &&
      (!topic || topic.noteIds.has(l.note_id))
    ),
    [logs, courseFilter, kindFilter, topic]
  )
  const history = useMemo(() => accuracyHistory(scopedLogs, 30, todayKey), [scopedLogs, todayKey])
  const accuracy = useMemo(() => accuracySummary(history, 7), [history])

  const filterLabel = topic ? topic.label : courseFilter ? courseById[courseFilter]?.name : null

  function start() {
    const queue = buildQueue(items, {
      courseId: courseFilter,
      kind: kindFilter,
      noteIds: topic ? topic.noteIds : null,
      todayKey,
      limit: dailyLimit(goal, today.count)
    })
    if (!queue.length) return
    setSession(queue)
  }

  async function changeGoal(itemsPerDay) {
    setGoal(await setReviewGoal(itemsPerDay))
    setGoalOpen(false)
  }

  if (session) {
    return (
      <Screen>
        <ReviewPlayer
          queue={session}
          goalItems={goal}
          doneTodayCount={today.count}
          courseById={courseById}
          onCelebrate={celebrate}
          onNotify={notify}
          onExit={() => setSession(null)}
        />
      </Screen>
    )
  }

  const semItens = items.length === 0

  return (
    <Screen>
      <ScreenHeader
        kicker="Repetição espaçada"
        title="Revisão"
        right={
          <PressableScale onClick={() => setGoalOpen(true)} className="chip" style={{ flexShrink: 0 }}>
            Meta · {goal}/dia
          </PressableScale>
        }
      />

      <ScrollArea>
        {semItens ? (
          <section className="card" style={{ padding: 'var(--space-lg)', position: 'relative', overflow: 'hidden' }}>
            <div className="brand-orb" style={{ width: 240, height: 240, top: -120, right: -70 }} />
            <div style={{ position: 'relative' }}>
              <h2 className="t-sectionTitle" style={{ margin: '0 0 var(--space-xs)' }}>Transforme suas notas em revisão</h2>
              <p className="t-body tsec" style={{ margin: '0 0 var(--space-md)' }}>
                Cada nota vira questões objetivas e flashcards. O que você erra volta logo;
                o que já sabe some por semanas. Comece gerando a partir das notas que você já tem.
              </p>
              <ReviewBackfill compact />
              <PressableScale onClick={() => setTab('notes')} className="btn btn-ghost btn-block" style={{ marginTop: 'var(--space-xs)' }}>
                Ver minhas notas
              </PressableScale>
            </div>
          </section>
        ) : (
          <>
            {/* ---- Meta do dia + ação principal ---- */}
            <section className="card rev-goal" style={{ marginBottom: 'var(--space-lg)' }}>
              <div style={{ textAlign: 'center', flexShrink: 0 }}>
                <ProgressRing ratio={today.ratio} size={92} stroke={7}>
                  <div style={{ textAlign: 'center' }}>
                    <div className="t-bigNumber" style={{ fontSize: 28, lineHeight: '26px' }}>{today.count}</div>
                    <MetaLabel style={{ fontSize: 8 }}>de {goal} itens</MetaLabel>
                  </div>
                </ProgressRing>
                <div style={{ marginTop: 8 }}>
                  <MetaLabel>
                    {today.met ? 'meta batida' : `faltam ${today.remaining} ${today.remaining === 1 ? 'item' : 'itens'}`}
                  </MetaLabel>
                </div>
              </div>

              <div className="rev-goal-stats">
                <Stat value={sessionSize} label="nesta rodada" />
                <Stat value={today.minutes} label="min hoje" />
                <Stat value={today.accuracy == null ? '—' : `${today.accuracy}%`} label="acerto hoje" />
                <Stat value={streak} label={streak === 1 ? 'dia seguido' : 'dias seguidos'} />
              </div>

              <div className="rev-goal-cta">
                <PressableScale
                  onClick={start}
                  className={`btn btn-block ${sessionSize ? 'btn-grad' : 'btn-ghost'}`}
                  disabled={!sessionSize}
                >
                  {sessionSize
                    ? `${today.met ? 'Revisar mais' : 'Revisar agora'} · ${sessionSize}`
                    : 'Nada vencendo agora'}
                </PressableScale>
                <MetaLabel style={{ textAlign: 'center' }}>
                  {sessionSize
                    ? `sorteados do que vence hoje · ${counts.atrasados} ${counts.atrasados === 1 ? 'atrasado' : 'atrasados'} entram primeiro`
                    : 'Volte amanhã — o intervalo é o que faz a memória durar'}
                </MetaLabel>
              </div>
            </section>

            {/* ---- Filtros ---- */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-sm)', marginBottom: 'var(--space-lg)' }}>
              <div className="graph-chips">
                {KIND_FILTERS.map((f) => (
                  <PressableScale
                    key={f.label}
                    onClick={() => setKindFilter(f.key)}
                    className="chip"
                    data-active={kindFilter === f.key}
                  >
                    {f.label}
                  </PressableScale>
                ))}
              </div>
              {courseChips.length > 0 && (
                <div className="graph-chips">
                  <PressableScale onClick={() => setCourseFilter(null)} className="chip" data-active={!courseFilter}>
                    Todos os cursos
                  </PressableScale>
                  {courseChips.map((c) => (
                    <PressableScale
                      key={c.id}
                      onClick={() => setCourseFilter(courseFilter === c.id ? null : c.id)}
                      className="chip chip-wrap"
                      data-active={courseFilter === c.id}
                    >
                      <CategoryGlyph shape={c.shape} size={15} active={courseFilter === c.id} /> {c.name}
                    </PressableScale>
                  ))}
                </div>
              )}

              {/* ASSUNTO: recorte que atravessa cursos. A tag mora na nota, então o
                  filtro é "as notas com esta tag" — e o mesmo assunto pode aparecer
                  em duas matérias diferentes, que é justamente a graça. */}
              {topics.length > 0 && (
                <>
                  <MetaLabel>Assunto (tags das notas)</MetaLabel>
                  <div className="graph-chips">
                    <PressableScale onClick={() => setTopicFilter(null)} className="chip" data-active={!topicFilter}>
                      Todos os assuntos
                    </PressableScale>
                    {(allTopics ? topics : topics.slice(0, 8)).map((t) => (
                      <PressableScale
                        key={t.key}
                        onClick={() => setTopicFilter(topicFilter === t.key ? null : t.key)}
                        className="chip chip-wrap"
                        data-active={topicFilter === t.key}
                        title={`${t.items} itens em ${t.notes} ${t.notes === 1 ? 'nota' : 'notas'}`}
                      >
                        {t.label} <span className="t-microLabel tter" style={{ marginLeft: 4 }}>{t.items}</span>
                      </PressableScale>
                    ))}
                    {topics.length > 8 && (
                      <PressableScale onClick={() => setAllTopics((v) => !v)} className="chip">
                        {allTopics ? 'Ver menos' : `+${topics.length - 8}`}
                      </PressableScale>
                    )}
                  </div>
                </>
              )}
            </div>

            {/* ---- O ACERVO (não é a fila de hoje — o rótulo precisa deixar claro) ---- */}
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 'var(--space-sm)' }}>
              <h2 className="t-sectionTitle" style={{ margin: 0 }}>Seu acervo</h2>
              <MetaLabel>{counts.total} ITENS</MetaLabel>
            </div>
            <div className="rev-stats" style={{ marginBottom: 'var(--space-sm)' }}>
              <StatCard value={deck.questions} label={deck.questions === 1 ? 'questão' : 'questões'} />
              <StatCard value={deck.flashcards} label={deck.flashcards === 1 ? 'flashcard' : 'flashcards'} />
              <StatCard value={counts.novos} label={counts.novos === 1 ? 'ainda não visto' : 'ainda não vistos'} />
              <StatCard value={counts.fracos} label={counts.fracos === 1 ? 'ponto fraco' : 'pontos fracos'} />
            </div>
            <p className="t-body tsec" style={{ margin: '0 0 var(--space-lg)' }}>
              {counts.novos
                ? `No ritmo de ${goal} por dia, você vê tudo o que ainda não viu em cerca de ${diasParaVerTudo} ${diasParaVerTudo === 1 ? 'dia' : 'dias'} — e o que já viu volta sozinho no intervalo certo.`
                : 'Você já passou por todo o acervo pelo menos uma vez; daqui em diante é o intervalo que manda.'}
            </p>

            {/* ---- Histórico do índice de acerto ---- */}
            <section style={{ marginBottom: 'var(--space-lg)' }}>
              <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 'var(--space-sm)', gap: 'var(--space-sm)' }}>
                <h2 className="t-sectionTitle" style={{ margin: 0 }}>Índice de acerto</h2>
                <MetaLabel>{filterLabel ? filterLabel.toUpperCase() : 'ÚLTIMOS 30 DIAS'}</MetaLabel>
              </div>
              <div className="card" style={{ padding: 'var(--space-md)' }}>
                {accuracy.total.count === 0 ? (
                  <p className="t-body tsec" style={{ margin: 0 }}>
                    Ainda não há respostas {filterLabel ? 'neste recorte' : ''} nos últimos 30 dias.
                    O índice aparece assim que você revisar.
                  </p>
                ) : (
                  <>
                    <div className="rev-acc-head">
                      <div>
                        <div className="t-bigNumber" style={{ fontSize: 34, lineHeight: '32px' }}>
                          {accuracy.recent.accuracy ?? '—'}
                          <span className="t-meta tter">%</span>
                        </div>
                        <div style={{ marginTop: 3 }}><MetaLabel>acerto · 7 dias</MetaLabel></div>
                      </div>
                      <div>
                        <div className="t-bigNumber" style={{ fontSize: 22, lineHeight: '22px' }}>
                          {accuracy.delta == null ? '—' : `${accuracy.delta > 0 ? '+' : ''}${accuracy.delta}`}
                          {accuracy.delta != null && <span className="t-meta tter">pp</span>}
                        </div>
                        <div style={{ marginTop: 3 }}><MetaLabel>vs. 7 anteriores</MetaLabel></div>
                      </div>
                      <div>
                        <div className="t-bigNumber" style={{ fontSize: 22, lineHeight: '22px' }}>
                          {accuracy.total.accuracy}<span className="t-meta tter">%</span>
                        </div>
                        <div style={{ marginTop: 3 }}><MetaLabel>{accuracy.total.count} respostas</MetaLabel></div>
                      </div>
                    </div>
                    <AccuracyChart data={history} average={accuracy.total.accuracy} />
                    <MetaLabel style={{ display: 'block', marginTop: 'var(--space-sm)' }}>
                      LINHA = MÉDIA DO PERÍODO · DIA SEM REVISÃO FICA VAZIO
                    </MetaLabel>
                  </>
                )}
              </div>
            </section>

            {/* ---- Previsão ---- */}
            <section style={{ marginBottom: 'var(--space-lg)' }}>
              <h2 className="t-sectionTitle" style={{ margin: '0 0 var(--space-sm)' }}>Próximos 14 dias</h2>
              <div className="card" style={{ padding: 'var(--space-md)' }}>
                <Forecast data={next14} />
              </div>
            </section>

            {/* ---- Pontos fracos ---- */}
            {weakest.length > 0 && (
              <section style={{ marginBottom: 'var(--space-lg)' }}>
                <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 'var(--space-sm)' }}>
                  <h2 className="t-sectionTitle" style={{ margin: 0 }}>Onde você mais erra</h2>
                  <MetaLabel>{counts.fracos}</MetaLabel>
                </div>
                {weakest.map((it) => (
                  <PressableScale
                    as="div"
                    key={it.id}
                    onClick={() => it.note_id && openNote(it.note_id)}
                    className="rev-item-row"
                    style={{ cursor: it.note_id ? 'pointer' : 'default' }}
                  >
                    <span className="badge" style={{ marginTop: 2 }}>{KIND_LABEL[it.kind]}</span>
                    <span className="t-label clamp-2" style={{ flex: 1, minWidth: 0 }}>{it.front}</span>
                    <MetaLabel style={{ flexShrink: 0 }}>{it.lapses || 0}×</MetaLabel>
                  </PressableScale>
                ))}
              </section>
            )}

            {/* ---- Gerar mais ---- */}
            <MetaLabel>Gerar a partir das notas</MetaLabel>
            <div style={{ marginTop: 8 }}><ReviewBackfill /></div>
          </>
        )}
      </ScrollArea>

      <Sheet open={goalOpen} onClose={() => setGoalOpen(false)} title="Meta diária de revisão">
        <p className="t-body tsec" style={{ marginTop: 0 }}>
          Quantos itens por dia — é este número que define o tamanho da fila. O tempo continua
          sendo contado e vira sessão de estudo (XP e streak), só não é o alvo: em itens dá para
          saber quando a rodada acaba. É uma meta separada das metas semanais dos cursos.
        </p>
        <div style={{ display: 'flex', gap: 'var(--space-xs)', flexWrap: 'wrap' }}>
          {GOAL_PRESETS.map((n) => (
            <PressableScale key={n} onClick={() => changeGoal(n)} className="chip" data-active={goal === n} style={{ flex: 1, justifyContent: 'center' }}>
              {n} itens
            </PressableScale>
          ))}
        </div>
        <MetaLabel style={{ display: 'block', marginTop: 'var(--space-sm)' }}>
          ≈ {Math.round(goal / 1.6)} A {Math.round(goal / 0.8)} MIN POR DIA
        </MetaLabel>
      </Sheet>
    </Screen>
  )
}

function Stat({ value, label }) {
  return (
    <div>
      <div className="t-bigNumber" style={{ fontSize: 30, lineHeight: '28px' }}>{value}</div>
      <div style={{ marginTop: 3 }}><MetaLabel>{label}</MetaLabel></div>
    </div>
  )
}

function StatCard({ value, label }) {
  return (
    <div className="card rev-stat">
      <div className="t-bigNumber" style={{ fontSize: 26, lineHeight: '24px' }}>{value}</div>
      <div style={{ marginTop: 4 }}><MetaLabel>{label}</MetaLabel></div>
    </div>
  )
}

/**
 * Histórico do índice de acerto, um dia por coluna.
 *
 * Duas decisões que a leitura exige:
 *  · dia SEM revisão não é 0% — é buraco. Vira um traço na base, não uma barra
 *    zerada, senão descansar no domingo parece ter errado tudo no domingo.
 *  · a espessura da tinta acompanha o volume do dia: 100% em 2 cartas e 100% em
 *    80 cartas não podem parecer a mesma conquista.
 * A linha horizontal é a média do período — o referencial que diz se a barra de
 * hoje é boa ou só parece boa.
 */
function AccuracyChart({ data, average }) {
  const maxCount = Math.max(1, ...data.map((d) => d.count))
  return (
    <>
      <div className="rev-acc" style={{ '--rev-acc-avg': `${100 - (average || 0)}%` }}>
        {average != null && <span className="rev-acc-avg" aria-hidden="true" />}
        {data.map((d) => (
          <div
            key={d.day}
            className="rev-acc-col"
            title={d.count ? `${d.day}: ${d.accuracy}% em ${d.count} ${d.count === 1 ? 'resposta' : 'respostas'}` : `${d.day}: sem revisão`}
          >
            {d.count ? (
              <span
                className="rev-acc-bar"
                style={{
                  height: `${Math.max(3, d.accuracy)}%`,
                  opacity: 0.45 + 0.55 * Math.min(1, d.count / maxCount)
                }}
              />
            ) : (
              <span className="rev-acc-gap" />
            )}
          </div>
        ))}
      </div>
      <div className="rev-forecast-axis">
        <span className="t-microLabel uppercase tter" style={{ flex: 1, textAlign: 'left' }}>30 DIAS ATRÁS</span>
        <span className="t-microLabel uppercase tter" style={{ flex: 1, textAlign: 'right' }}>HOJE</span>
      </div>
    </>
  )
}

/**
 * Previsão de carga: quantos itens vencem em cada um dos próximos dias.
 * Serve para ver antes que uma segunda-feira vai chegar com 90 cartas —
 * dá tempo de adiantar no fim de semana.
 */
function Forecast({ data }) {
  const max = Math.max(1, ...data)
  return (
    <>
      <div className="rev-forecast">
        {data.map((n, i) => (
          <div key={i} className="rev-forecast-col" data-today={i === 0 ? '' : undefined} title={`${n} itens`}>
            <span className="rev-forecast-bar" style={{ height: `${Math.max(2, (n / max) * 100)}%` }} />
          </div>
        ))}
      </div>
      <div className="rev-forecast-axis">
        {data.map((_, i) => (
          <span key={i} className="t-microLabel uppercase tter">{i === 0 ? 'HOJE' : i % 3 === 0 ? `+${i}` : ''}</span>
        ))}
      </div>
    </>
  )
}
