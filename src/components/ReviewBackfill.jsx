import { useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { backfillReviewItems, notesMissingReview } from '../db/review-repo.js'
import { useApp } from '../state/store.jsx'
import { MetaLabel, PressableScale } from './primitives.jsx'

/**
 * Geração em lote de questões e flashcards para as notas que já existem —
 * o "primeiro momento" do sistema de revisão, antes de qualquer nota nova.
 *
 * Mora num componente próprio porque aparece em DOIS lugares: no vazio da tela
 * de Revisão (onde a pessoa descobre que precisa disso) e em Configurações
 * (onde ela volta depois de escrever mais notas). Duplicar a barra de progresso
 * nos dois seria a receita para os dois divergirem.
 *
 * Só CRIA itens novos: nota que já tem questão/flashcard é pulada, nenhuma nota
 * é lida para escrita nem alterada.
 */
export default function ReviewBackfill({ compact = false }) {
  const { notify } = useApp()
  const [job, setJob] = useState(null) // { done, total, title } enquanto roda
  const stop = useRef(false)
  const pending = useLiveQuery(() => notesMissingReview().then((l) => l.length), [], 0)
  const online = typeof navigator === 'undefined' ? true : navigator.onLine

  async function run() {
    if (job) return
    const notes = await notesMissingReview()
    if (!notes.length) { notify('Todas as notas já têm material de revisão.'); return }
    const ok = window.confirm(
      `Gerar questões e flashcards por IA para ${notes.length} ${notes.length === 1 ? 'nota' : 'notas'}?\n\n` +
      'Leva cerca de 4 s por nota (o ritmo é limitado de propósito, para não estourar o limite da IA). ' +
      'Nenhuma nota é alterada — só são criados os itens de revisão.'
    )
    if (!ok) return

    stop.current = false
    setJob({ done: 0, total: notes.length, title: null })
    try {
      const r = await backfillReviewItems({ onProgress: setJob, shouldStop: () => stop.current })
      notify(
        r.stopped
          ? `Interrompido: ${r.notes} nota(s) processadas.`
          : `Pronto: ${r.questions} questões e ${r.flashcards} flashcards de ${r.notes} nota(s).` +
            (r.failed ? ` ${r.failed} falharam.` : '')
      )
    } catch (e) {
      notify('Falha ao gerar revisão: ' + (e?.message || e))
    } finally { setJob(null) }
  }

  if (job) {
    const pct = Math.round((job.done / Math.max(1, job.total)) * 100)
    return (
      <div className={compact ? '' : 'card'} style={compact ? {} : { padding: 'var(--space-md)' }}>
        <div className="rev-jobbar"><span style={{ width: `${pct}%` }} /></div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--space-sm)', margin: '8px 0 var(--space-sm)' }}>
          <MetaLabel>{job.done} / {job.total}</MetaLabel>
          <span className="t-label tsec clamp-1" style={{ flex: 1, minWidth: 0, textAlign: 'right' }}>{job.title || ''}</span>
        </div>
        <PressableScale onClick={() => { stop.current = true }} className="btn btn-ghost btn-block" style={{ color: 'var(--text-secondary)' }}>
          Interromper
        </PressableScale>
      </div>
    )
  }

  const button = (
    <PressableScale
      onClick={run}
      className={compact ? 'btn btn-grad btn-block' : 'btn btn-ghost btn-block'}
      disabled={!online || pending === 0}
      style={{ opacity: !online || pending === 0 ? 0.6 : 1 }}
    >
      {pending === 0
        ? 'Todas as notas já têm revisão'
        : `Gerar revisão de ${pending} nota${pending === 1 ? '' : 's'}`}
    </PressableScale>
  )

  if (compact) return button

  return (
    <div className="card" style={{ padding: 'var(--space-md)' }}>
      <p className="t-body tsec" style={{ margin: '0 0 var(--space-md)' }}>
        A IA lê cada nota e cria questões objetivas e flashcards na quantidade adequada ao tamanho
        do conteúdo. Notas enriquecidas daqui em diante já ganham os itens automaticamente — isto aqui
        é para as que já existiam.
      </p>
      {button}
    </div>
  )
}
