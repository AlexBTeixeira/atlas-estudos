import { useEffect, useRef, useState } from 'react'
import { api } from '../api/client.js'
import { JOB_STATUS_LABEL, isActiveJob } from '../lib/disciplines.js'
import { PressableScale, MetaLabel } from './primitives.jsx'

/**
 * Painel de LEITURA do portal para uma disciplina: dispara "Atualizar do portal"
 * (um job `sync` que um agente local executa), mostra o job ao vivo e diz se há
 * alguma máquina online para pegá-lo.
 *
 * O polling só roda enquanto esta tela está aberta E há job ativo — não fica
 * batendo no Worker à toa.
 */
export default function PortalPanel({ discipline, profileLabel, notify }) {
  const [data, setData] = useState(null) // { jobs, agents, config }
  const [busy, setBusy] = useState(false)
  const timer = useRef(null)

  async function load() {
    try { setData(await api.portal.jobs(discipline.id)) } catch { /* Worker sem migração 0006: silencioso */ }
  }

  useEffect(() => {
    load()
    return () => clearTimeout(timer.current)
  }, [discipline.id])

  // Reagenda o próximo poll conforme houver job ativo (10s) ou não (para).
  useEffect(() => {
    clearTimeout(timer.current)
    const active = (data?.jobs || []).some(isActiveJob)
    if (active) timer.current = setTimeout(load, 10000)
    return () => clearTimeout(timer.current)
  }, [data])

  const job = (data?.jobs || []).find(isActiveJob) || (data?.jobs || [])[0]
  const onlineAgents = (data?.agents || []).filter((a) => a.online)
  const active = job && isActiveJob(job)

  async function refresh() {
    setBusy(true)
    try {
      await api.portal.createJob({ kind: 'sync', discipline_id: discipline.id })
      notify?.(onlineAgents.length ? 'Leitura do portal na fila.' : 'Na fila — vai rodar quando um agente estiver ligado.')
      await load()
    } catch (e) {
      notify?.(e?.detail || e?.message || 'Não foi possível enfileirar.')
      await load()
    } finally { setBusy(false) }
  }
  async function cancel() {
    if (!job) return
    try { await api.portal.cancelJob(job.id); await load() } catch {}
  }

  const p = job?.progress || {}
  const pct = typeof p.pct === 'number' ? Math.round(p.pct) : null

  return (
    <div className="card card-pad" style={{ marginBottom: 'var(--space-lg)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-sm)' }}>
        <span className="agent-dot" data-online={onlineAgents.length ? '' : undefined} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="t-bodyEmphasis">Progresso do portal — {profileLabel}</div>
          <MetaLabel>
            {onlineAgents.length
              ? `${onlineAgents.length} ${onlineAgents.length === 1 ? 'AGENTE ONLINE' : 'AGENTES ONLINE'}`
              : 'NENHUM AGENTE ONLINE'}
          </MetaLabel>
        </div>
        {active
          ? <PressableScale onClick={cancel} className="chip" style={{ flexShrink: 0 }}>Cancelar</PressableScale>
          : <PressableScale onClick={refresh} className="chip" disabled={busy} style={{ flexShrink: 0 }}>{busy ? '…' : 'Atualizar do portal'}</PressableScale>}
      </div>

      {job && (
        <div style={{ marginTop: 'var(--space-sm)' }}>
          <MetaLabel>
            {JOB_STATUS_LABEL[job.status] || job.status}
            {pct != null ? ` · ${pct}%` : ''}
            {p.disciplina ? ` · ${p.disciplina}` : ''}
          </MetaLabel>
          {active && pct != null && (
            <div className="meter" style={{ marginTop: 6 }}><span style={{ width: `${pct}%` }} /></div>
          )}
          {job.status === 'falhou' && job.error && (
            <p className="t-body tsec" style={{ margin: '6px 0 0' }}>{job.error}</p>
          )}
          {job.log_tail && active && <pre className="job-log">{job.log_tail}</pre>}
        </div>
      )}
      <p className="t-body tsec section-note" style={{ margin: '8px 0 0' }}>
        A leitura roda numa máquina sua com <code>python fia_cli.py agente</code>. O cookie do portal fica só nessa máquina.
      </p>
    </div>
  )
}
