import { useEffect, useRef, useState } from 'react'
import { api } from '../api/client.js'
import { JOB_STATUS_LABEL, isActiveJob, jobKindLabel, jobResumoLabel, assistirEstimateSeconds, hoursLabel } from '../lib/disciplines.js'
import { PressableScale, MetaLabel } from './primitives.jsx'

/**
 * Painel de tarefas do portal para um ESCOPO — uma disciplina (`disciplineId`)
 * ou o curso inteiro (só `profile`). Dispara as três tarefas que um agente local
 * executa e mostra a que está rodando ao vivo:
 *
 *   - `sync`     — atualiza o progresso (tempo registrado por aula);
 *   - `files`    — baixa os materiais e legendas do portal para o app;
 *   - `assistir` — registra tempo assistido reproduzindo os vídeos em ritmo real.
 *
 * O `assistir` só aparece por disciplina (`allowAssistir`): "o curso inteiro"
 * de um clique seria uma sessão sem fim. O polling só roda enquanto a tela está
 * aberta E há tarefa ativa — não fica batendo no Worker à toa.
 */
export default function PortalPanel({ disciplineId = null, profile, title, allowAssistir = false, lessons = [], notify }) {
  const [data, setData] = useState(null) // { jobs, agents, config }
  const [busy, setBusy] = useState(false)
  const [assistOpen, setAssistOpen] = useState(false)
  const [velocidade, setVelocidade] = useState(2)
  const [doZero, setDoZero] = useState(false)
  const timer = useRef(null)

  async function load() {
    try {
      const d = await api.portal.jobs(disciplineId || undefined)
      // Curso inteiro: fica só com as tarefas DESTE perfil e sem disciplina.
      if (!disciplineId) d.jobs = (d.jobs || []).filter((j) => j.profile === profile && !j.discipline_id)
      setData(d)
    } catch { /* Worker sem a migração 0006: silencioso */ }
  }

  useEffect(() => { load(); return () => clearTimeout(timer.current) }, [disciplineId, profile])

  // Reagenda o próximo poll conforme houver tarefa ativa (8s) ou não (para).
  useEffect(() => {
    clearTimeout(timer.current)
    if ((data?.jobs || []).some(isActiveJob)) timer.current = setTimeout(load, 8000)
    return () => clearTimeout(timer.current)
  }, [data])

  const jobs = data?.jobs || []
  const job = jobs.find(isActiveJob) || jobs[0]
  const onlineAgents = (data?.agents || []).filter((a) => a.online)
  const active = job && isActiveJob(job)

  async function create(kind, options) {
    setBusy(true)
    try {
      await api.portal.createJob({ kind, discipline_id: disciplineId || undefined, profile, options })
      notify?.(onlineAgents.length ? 'Tarefa na fila.' : 'Na fila — vai rodar quando um agente estiver ligado.')
      setAssistOpen(false)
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
  function startAssistir() {
    if (!window.confirm(
      'Registrar tempo reproduz os vídeos em ritmo real, na sua máquina, e credita o tempo no portal. ' +
      'Uma disciplina inteira pode levar horas — dá para cancelar a qualquer momento. Começar?'
    )) return
    create('assistir', { velocidade, do_zero: doZero })
  }

  const p = job?.progress || {}
  const pct = typeof p.pct === 'number' ? Math.round(p.pct) : null
  const resumo = jobResumoLabel(p.resumo)

  return (
    <div className="card card-pad" style={{ marginBottom: 'var(--space-lg)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-sm)' }}>
        <span className="agent-dot" data-online={onlineAgents.length ? '' : undefined} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="t-bodyEmphasis">{title}</div>
          <MetaLabel>
            {onlineAgents.length
              ? `${onlineAgents.length} ${onlineAgents.length === 1 ? 'AGENTE ONLINE' : 'AGENTES ONLINE'}`
              : 'NENHUM AGENTE ONLINE'}
          </MetaLabel>
        </div>
        {active && <PressableScale onClick={cancel} className="chip" style={{ flexShrink: 0 }}>Cancelar</PressableScale>}
      </div>

      {/* Ações — quando nada está rodando neste escopo */}
      {!active && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-xs)', marginTop: 'var(--space-sm)' }}>
          <PressableScale onClick={() => create('sync', {})} className="chip" disabled={busy}>Atualizar progresso</PressableScale>
          <PressableScale onClick={() => create('files', { materiais: true, legendas: true })} className="chip" disabled={busy}>Buscar arquivos</PressableScale>
          {allowAssistir && (
            <PressableScale onClick={() => setAssistOpen((o) => !o)} className="chip" disabled={busy} data-active={assistOpen || undefined}>
              Registrar tempo
            </PressableScale>
          )}
        </div>
      )}

      {/* Opções do "registrar tempo" (assistir) */}
      {!active && allowAssistir && assistOpen && (() => {
        const est = assistirEstimateSeconds(lessons, { velocidade, doZero })
        return (
          <div className="card card-pad" style={{ marginTop: 'var(--space-sm)' }}>
            <MetaLabel style={{ display: 'block', marginBottom: 6 }}>Velocidade</MetaLabel>
            <div style={{ display: 'flex', gap: 'var(--space-xs)', marginBottom: 'var(--space-sm)' }}>
              {[1, 1.5, 2, 3].map((v) => (
                <PressableScale key={v} onClick={() => setVelocidade(v)} className="chip" data-active={velocidade === v}>{v}x</PressableScale>
              ))}
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-sm)', marginBottom: 'var(--space-sm)', cursor: 'pointer' }}>
              <input type="checkbox" checked={doZero} onChange={(e) => setDoZero(e.target.checked)} />
              <span className="t-body">Reassistir do zero (ignora a posição já salva)</span>
            </label>
            {/* Estimativa de tempo REAL: a reprodução é pausada em tempo real, um
                vídeo por vez, então leva de verdade ~esse tanto. */}
            <div className="card card-pad" style={{ marginBottom: 'var(--space-sm)', background: 'var(--surface-muted)' }}>
              {est > 0 ? (
                <MetaLabel style={{ margin: 0 }}>
                  TEMPO ESTIMADO ~{hoursLabel(est)} A {velocidade}× · UM VÍDEO POR VEZ, EM SEQUÊNCIA
                </MetaLabel>
              ) : (
                <MetaLabel style={{ margin: 0 }}>
                  {(lessons || []).length ? 'TUDO JÁ REGISTRADO NESTA DISCIPLINA' : 'ATUALIZE O PROGRESSO PRIMEIRO PARA ESTIMAR O TEMPO'}
                </MetaLabel>
              )}
            </div>
            <PressableScale onClick={startAssistir} className="btn btn-ghost btn-block" disabled={busy}>Começar a registrar</PressableScale>
          </div>
        )
      })()}

      {/* Tarefa ao vivo / última */}
      {job && (
        <div style={{ marginTop: 'var(--space-sm)' }}>
          <MetaLabel>
            {jobKindLabel(job.kind)} · {JOB_STATUS_LABEL[job.status] || job.status}
            {pct != null && active ? ` · ${pct}%` : ''}
            {p.disciplina && active ? ` · ${p.disciplina}` : ''}
            {resumo ? ` · ${resumo}` : ''}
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
        As tarefas rodam numa máquina sua com <code>python fia_cli.py agente</code>. O cookie do portal fica só nessa máquina.
      </p>
    </div>
  )
}
