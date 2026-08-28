import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { answerItem, flushReview, logReviewSession } from '../db/review-repo.js'
import { intervalPreview, gradeForAnswer, GRADES } from '../lib/srs.js'
import { parseOptions, shuffleOptions, KIND_LABEL } from '../lib/review.js'
import { unlockSlug } from '../lib/gamification.js'
import { formatDuration } from '../lib/time.js'
import { MetaLabel, PressableScale } from './primitives.jsx'
import ProgressRing from './ProgressRing.jsx'

/**
 * Player de revisão — o modo de foco.
 *
 * Dois formatos, um único agendador (lib/srs.js):
 *  · QUESTÃO: alternativas objetivas. A correção é automática, então NÃO existe
 *    autoavaliação — acertou vale "médio", errou vale "errei". As alternativas
 *    são embaralhadas na exibição (a IA tende a botar a correta na primeira).
 *  · FLASHCARD: vira a carta e a pessoa se classifica em errei/difícil/médio/fácil,
 *    com o intervalo de cada botão MOSTRADO antes do clique.
 *
 * A fila é uma cópia local: item respondido com "errei" volta para o fim dela
 * (com algumas cartas de distância), então errar faz revisar de novo na hora —
 * é a mesma regra do agendamento entre dias, só que dentro da sessão.
 */

/** A quantas posições à frente um item errado volta a aparecer. */
const RELEARN_GAP = 4

export default function ReviewPlayer({ queue: initialQueue, goalItems, doneTodayCount = 0, onExit, onCelebrate, onNotify, courseById }) {
  const [queue, setQueue] = useState(initialQueue)
  const [pos, setPos] = useState(0)
  const [revealed, setRevealed] = useState(false)
  const [picked, setPicked] = useState(null)   // índice escolhido na questão
  const [tally, setTally] = useState({ done: 0, correct: 0, again: 0, seconds: 0 })
  const [finished, setFinished] = useState(false)
  const [awarded, setAwarded] = useState(null) // { xpGained } da sessão de estudo criada
  const shownAt = useRef(Date.now())
  /**
   * Itens que o dia JÁ tinha quando a sessão abriu — congelados na montagem.
   * A prop `doneTodayCount` vem de uma consulta viva aos logs, então ela cresce
   * conforme esta própria sessão grava respostas; somá-la a `tally.done` a cada
   * render contaria a mesma resposta duas vezes e a meta "bateria" na metade.
   */
  const baseCount = useRef(doneTodayCount)
  /** Segundos por curso — define a qual curso a sessão de estudo é atribuída. */
  const courseSeconds = useRef({})
  /**
   * Espelho do `tally` em ref. `finish` pode ser chamado no MESMO tique em que a
   * última resposta foi dada (grade com o teclado + Esc, ou ✕ logo depois): o
   * estado ainda não re-renderizou e o resumo sairia com um item a menos e o
   * tempo daquele item de fora — inclusive na hora de decidir se vira sessão de
   * estudo. O ref já está atualizado.
   */
  const tallyRef = useRef(tally)

  const item = queue[pos] || null

  // Embaralha as alternativas UMA vez por item (não a cada render).
  const shuffled = useMemo(() => {
    if (!item || item.kind !== 'question') return null
    const opts = parseOptions(item.options)
    if (opts.length < 2) return null
    return shuffleOptions(opts, item.answer_index ?? 0)
  }, [item?.id])

  /**
   * Cronômetro do item: reinicia só na carta nova, NÃO ao revelar a resposta.
   * O tempo de pensar antes de virar a carta (ou de escolher a alternativa) é
   * justamente o tempo de estudo; zerando na revelação, uma carta difícil de dois
   * minutos era registrada como cinco segundos — e agora esse número também vira
   * XP e minutos de sessão. O teto de 120 s por item segue valendo.
   */
  useEffect(() => { shownAt.current = Date.now() }, [item?.id])

  const total = queue.length
  const progress = total ? Math.min(1, tally.done / total) : 0
  const goal = Math.max(1, Math.round(goalItems))
  const dayCount = baseCount.current + tally.done
  const goalRatio = Math.min(1, dayCount / goal)

  /**
   * Fecha a sessão: sobe tudo o que foi respondido, registra o tempo como sessão
   * de estudo (XP/streak/metas do curso) e mostra o resumo.
   */
  const finish = useCallback(async () => {
    setFinished(true)
    flushReview()
    const done = tallyRef.current
    const study = await logReviewSession({ seconds: done.seconds, courseSeconds: courseSeconds.current })
    if (study) {
      setAwarded(study)
      onCelebrate?.(study.achievements)
      if (study.xpGained > 0) onNotify?.(`+${study.xpGained} XP de revisão.`)
    }
    if (done.done > 0) onCelebrate?.(await unlockSlug('primeira_revisao'))
    if (baseCount.current + done.done >= goal) onCelebrate?.(await unlockSlug('meta_revisao_batida'))
  }, [goal, onCelebrate, onNotify])

  /** Aplica a nota, agenda o item e avança. */
  const grade = useCallback(async (value, correct = null) => {
    if (!item) return
    const seconds = Math.round((Date.now() - shownAt.current) / 1000)
    await answerItem(item, value, { seconds, correct })

    // Mesmo teto de 120 s por item que o log usa (aba esquecida aberta não vira tempo de estudo).
    const counted = Math.min(120, Math.max(0, seconds))
    const key = item.course_id || 'null'
    courseSeconds.current[key] = (courseSeconds.current[key] || 0) + counted

    setTally((t) => {
      const next = {
        done: t.done + 1,
        correct: t.correct + (correct === true || (correct === null && value >= 2) ? 1 : 0),
        again: t.again + (value === 0 ? 1 : 0),
        seconds: t.seconds + counted
      }
      tallyRef.current = next
      return next
    })

    // "Errei" reentra na fila algumas cartas à frente (revisão dentro da sessão).
    setQueue((q) => {
      if (value !== 0) return q
      const next = [...q]
      const at = Math.min(next.length, pos + 1 + RELEARN_GAP)
      next.splice(at, 0, item)
      return next
    })

    setRevealed(false)
    setPicked(null)
    setPos((p) => p + 1)
  }, [item, pos])

  // Chegou ao fim da fila → resumo.
  useEffect(() => {
    if (!finished && pos > 0 && pos >= queue.length) finish()
  }, [pos, queue.length, finished, finish])

  /**
   * Escolha de alternativa em DOIS tempos: marcar e confirmar.
   *
   * Antes a primeira batida no dedo já corrigia — e numa grade 2×2 de telefone
   * isso transformava um toque torto em "errei", que ainda por cima empurra o
   * item para o fim da fila do dia. Agora a alternativa fica marcada, dá para
   * trocar quantas vezes quiser, e só o "Responder" corrige. Tocar de novo na
   * que já está marcada também confirma — quem tem certeza não perde o ritmo.
   */
  function pick(idx) {
    if (revealed || !shuffled) return
    if (picked === idx) { confirmAnswer(idx); return }
    setPicked(idx)
  }

  /** Fecha a resposta da questão: corrige e revela a explicação. */
  function confirmAnswer(idx = picked) {
    if (revealed || !shuffled || idx == null) return
    setPicked(idx)
    setRevealed(true)
  }

  const isQuestion = item?.kind === 'question'
  const answeredRight = isQuestion && shuffled ? picked === shuffled.answerIndex : null

  // Atalhos de teclado (desktop). No telefone tudo é toque, sem atalho na tela.
  useEffect(() => {
    if (finished) return
    function onKey(e) {
      if (e.key === 'Escape') { finish(); return }
      if (e.target?.tagName === 'INPUT' || e.target?.tagName === 'TEXTAREA') return
      const n = Number(e.key)
      if (isQuestion) {
        // 1–N marca (sem corrigir); espaço/Enter confirma. Mesmo contrato do dedo.
        if (!revealed && shuffled && n >= 1 && n <= shuffled.options.length) { e.preventDefault(); setPicked(n - 1) }
        else if (!revealed && picked != null && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); confirmAnswer(picked) }
        else if (revealed && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); grade(gradeForAnswer(answeredRight), answeredRight) }
        return
      }
      if (!revealed && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); setRevealed(true) }
      else if (revealed && n >= 1 && n <= 4) { e.preventDefault(); grade(n - 1) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [finished, revealed, isQuestion, shuffled, answeredRight, picked, grade, finish])

  if (finished || !item) {
    return (
      <Summary
        tally={tallyRef.current}
        goal={goal}
        goalRatio={goalRatio}
        dayCount={dayCount}
        awarded={awarded}
        remaining={Math.max(0, queue.length - pos)}
        onExit={onExit}
      />
    )
  }

  const course = item.course_id ? courseById?.[item.course_id] : null
  const previews = intervalPreview(item)

  return (
    <div className="rev-player">
      <header className="rev-player-head">
        <PressableScale onClick={finish} className="rev-close" aria-label="Encerrar revisão">✕</PressableScale>
        <div className="rev-progress" aria-hidden="true"><span style={{ width: `${progress * 100}%` }} /></div>
        <MetaLabel>{tally.done}/{total}</MetaLabel>
        <ProgressRing ratio={goalRatio} size={26} stroke={3} />
      </header>

      <div className="rev-player-body">
        <div className="rev-player-inner">
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-xs)', flexWrap: 'wrap' }}>
            <span className="badge">{KIND_LABEL[item.kind]}</span>
            {item.state === 'new' && <span className="badge">Novo</span>}
            {(item.lapses || 0) >= 2 && <span className="badge">Você erra esta</span>}
            {course && <MetaLabel>{course.name}</MetaLabel>}
          </div>

          <div className="card rev-card">
            <p className="rev-prompt">{item.front}</p>

            {isQuestion && shuffled && (
              <div className="rev-options" style={{ marginTop: 'var(--space-lg)' }}>
                {shuffled.options.map((opt, i) => (
                  <PressableScale
                    key={i}
                    onClick={() => pick(i)}
                    className="rev-option"
                    disabled={revealed}
                    data-state={optionState(revealed, i, picked, shuffled.answerIndex)}
                  >
                    <span className="rev-option-key">{String.fromCharCode(65 + i)}</span>
                    <span className="rev-option-text t-body">{opt}</span>
                  </PressableScale>
                ))}
              </div>
            )}

            {revealed && (
              <div className="rev-answer">
                {isQuestion ? (
                  <>
                    <MetaLabel color={answeredRight ? 'var(--text)' : 'var(--text-secondary)'}>
                      {answeredRight ? 'Você acertou' : 'Você errou — volta ainda hoje'}
                    </MetaLabel>
                    {item.back && <p className="t-body" style={{ margin: '6px 0 0' }}>{item.back}</p>}
                  </>
                ) : (
                  <>
                    <MetaLabel>Resposta</MetaLabel>
                    <p className="t-body" style={{ margin: '6px 0 0', fontSize: 17, lineHeight: '26px' }}>{item.back}</p>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="rev-actions">
        <div className="rev-actions-inner">
          {isQuestion ? (
            revealed ? (
              <>
                <PressableScale onClick={() => grade(gradeForAnswer(answeredRight), answeredRight)} className="btn btn-primary btn-block">
                  Continuar
                </PressableScale>
                <MetaLabel micro style={{ display: 'block' }}>
                  <span className="rev-hint">ESPAÇO PARA SEGUIR</span>
                </MetaLabel>
              </>
            ) : (
              <>
                <PressableScale
                  onClick={() => confirmAnswer()}
                  className={`btn btn-block ${picked == null ? 'btn-ghost' : 'btn-primary'}`}
                  disabled={picked == null}
                  style={{ opacity: picked == null ? 0.55 : 1 }}
                >
                  {picked == null
                    ? 'Escolha uma alternativa'
                    : `Responder ${String.fromCharCode(65 + picked)}`}
                </PressableScale>
                <MetaLabel micro style={{ display: 'block' }}>
                  <span className="rev-hint">
                    {picked == null
                      ? `TECLAS 1–${shuffled?.options.length || 4} PARA ESCOLHER`
                      : 'ESPAÇO PARA CONFIRMAR · 1–' + (shuffled?.options.length || 4) + ' PARA TROCAR'}
                  </span>
                </MetaLabel>
              </>
            )
          ) : revealed ? (
            <>
              <div className="rev-grades">
                {previews.map((g) => (
                  <PressableScale
                    key={g.value}
                    onClick={() => grade(g.value)}
                    className="rev-grade"
                    data-tone={g.value <= 1 ? 'hard' : undefined}
                  >
                    <span className="t-bodyEmphasis">{g.label}</span>
                    <span className="t-microLabel uppercase" style={{ opacity: 0.7 }}>{g.when}</span>
                  </PressableScale>
                ))}
              </div>
              <MetaLabel micro style={{ display: 'block' }}>
                <span className="rev-hint">TECLAS 1–4 PARA CLASSIFICAR</span>
              </MetaLabel>
            </>
          ) : (
            <>
              <PressableScale onClick={() => setRevealed(true)} className="btn btn-primary btn-block">
                Mostrar resposta
              </PressableScale>
              <MetaLabel micro style={{ display: 'block' }}>
                <span className="rev-hint">ESPAÇO PARA VIRAR</span>
              </MetaLabel>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

/**
 * Estado visual de cada alternativa. Antes de confirmar existe o estado
 * `picked` — a marca da escolha, ainda reversível e sem dizer se está certa.
 */
function optionState(revealed, index, picked, answerIndex) {
  if (!revealed) return index === picked ? 'picked' : undefined
  if (index === answerIndex) return 'correct'
  if (index === picked) return 'wrong'
  return 'dim'
}

/** Resumo do fim da sessão — inclui o estado da meta diária. */
function Summary({ tally, goal, goalRatio, dayCount, awarded, remaining, onExit }) {
  const accuracy = tally.done ? Math.round((tally.correct / tally.done) * 100) : null
  const met = dayCount >= goal
  const faltam = Math.max(0, goal - dayCount)

  return (
    <div className="rev-player">
      <div className="rev-player-body">
        <div className="rev-player-inner" style={{ justifyContent: 'center' }}>
          <section className="card rev-summary">
            <div style={{ display: 'grid', placeItems: 'center', marginBottom: 'var(--space-md)' }}>
              <ProgressRing ratio={goalRatio} size={92} stroke={7}>
                <div style={{ textAlign: 'center' }}>
                  <div className="t-bigNumber" style={{ fontSize: 26, lineHeight: '24px' }}>{dayCount}</div>
                  <MetaLabel style={{ fontSize: 8 }}>de {goal}</MetaLabel>
                </div>
              </ProgressRing>
            </div>

            <h2 className="t-sectionTitle" style={{ margin: 0 }}>
              {met ? 'Meta de revisão batida' : tally.done ? 'Sessão encerrada' : 'Nada revisado ainda'}
            </h2>
            <p className="t-body tsec" style={{ margin: '6px auto 0', maxWidth: 380 }}>
              {met
                ? `Você respondeu os ${goal} itens de hoje. O resto do baralho volta amanhã.`
                : tally.done
                  ? `Faltam ${faltam} ${faltam === 1 ? 'item' : 'itens'} para a meta de hoje.`
                  : 'Escolha um filtro ou gere questões e flashcards das suas notas.'}
            </p>

            {tally.done > 0 && (
              <div className="rev-summary-nums">
                <div>
                  <div className="t-bigNumber" style={{ fontSize: 30, lineHeight: '28px' }}>{tally.done}</div>
                  <MetaLabel>respondidos</MetaLabel>
                </div>
                <div>
                  <div className="t-bigNumber" style={{ fontSize: 30, lineHeight: '28px' }}>{accuracy}<span className="t-meta tter">%</span></div>
                  <MetaLabel>acerto</MetaLabel>
                </div>
                <div>
                  <div className="t-bigNumber" style={{ fontSize: 30, lineHeight: '28px' }}>{tally.again}</div>
                  <MetaLabel>voltam hoje</MetaLabel>
                </div>
              </div>
            )}

            <MetaLabel>
              {formatDuration(tally.seconds)} nesta sessão
              {awarded ? ` · +${awarded.xpGained} XP` : ''}
              {remaining ? ` · ${remaining} na fila` : ''}
            </MetaLabel>
          </section>
        </div>
      </div>

      <div className="rev-actions">
        <div className="rev-actions-inner">
          <PressableScale onClick={onExit} className={`btn btn-block ${met ? 'btn-grad' : 'btn-primary'}`}>Concluir</PressableScale>
        </div>
      </div>
    </div>
  )
}
