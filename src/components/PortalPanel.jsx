import { useEffect, useRef, useState } from 'react'
import { api } from '../api/client.js'
import { JOB_STATUS_LABEL, isActiveJob, jobKindLabel, jobResumoLabel, assistirEstimateSeconds, hoursLabel, clockLabel } from '../lib/disciplines.js'
import { relativeFromNow } from '../lib/time.js'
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
 *
 * O painel tem de PROVAR que algo está acontecendo: o clique entra na tela na
 * hora (a tarefa criada é inserida antes do próximo poll), a tarefa ativa tem
 * relógio correndo e log visível, e a última concluída continua à vista com o
 * resultado e o log. Antes o log só existia enquanto rodava e a leitura da fila
 * falhava em silêncio — clicar em "Atualizar" e não ver nada era indistinguível
 * de não ter funcionado. `onActivity(job|null)` avisa a tela para ela poder
 * mostrar o estado no cabeçalho.
 */
const POLL_RUNNING_MS = 4000
const POLL_QUEUED_MS = 6000
const HISTORY = 5

export default function PortalPanel({ disciplineId = null, profile, title, allowAssistir = false, lessons = [], notify, onActivity }) {
  const [data, setData] = useState(null) // { jobs, agents, config }
  const [loadError, setLoadError] = useState('')
  const [busy, setBusy] = useState(false)
  const [assistOpen, setAssistOpen] = useState(false)
  const [velocidade, setVelocidade] = useState(2)
  const [doZero, setDoZero] = useState(false)
  const [openLog, setOpenLog] = useState(null) // id da tarefa com log aberto no histórico
  const [, setTick] = useState(0)
  const timer = useRef(null)

  async function load() {
    try {
      const d = await api.portal.jobs(disciplineId || undefined)
      // Curso inteiro: fica só com as tarefas DESTE perfil e sem disciplina.
      if (!disciplineId) d.jobs = (d.jobs || []).filter((j) => j.profile === profile && !j.discipline_id)
      setData(d)
      setLoadError('')
    } catch (e) {
      setLoadError(e?.detail || e?.message || 'Não foi possível ler a fila do portal.')
    }
  }

  useEffect(() => { load(); return () => clearTimeout(timer.current) }, [disciplineId, profile])

  const jobs = data?.jobs || []
  const job = jobs.find(isActiveJob) || null
  const last = job ? null : jobs[0] || null
  const history = jobs.filter((j) => j !== job && j !== last).slice(0, HISTORY)
  const onlineAgents = (data?.agents || []).filter((a) => a.online)

  // Reagenda o próximo poll conforme houver tarefa ativa (mais rápido rodando).
  useEffect(() => {
    clearTimeout(timer.current)
    if (job) timer.current = setTimeout(load, job.status === 'rodando' ? POLL_RUNNING_MS : POLL_QUEUED_MS)
    return () => clearTimeout(timer.current)
  }, [data])

  // Relógio da tarefa ativa: redesenha a cada segundo só enquanto há uma.
  useEffect(() => {
    if (!job) return
    const t = setInterval(() => setTick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [job?.id])

  const jobKey = job ? `${job.id}:${job.status}:${job.progress?.pct ?? ''}` : ''
  useEffect(() => { onActivity?.(job) }, [jobKey])
  useEffect(() => () => onActivity?.(null), [])

  async function create(kind, options) {
    setBusy(true)
    try {
      const created = await api.portal.createJob({ kind, discipline_id: disciplineId || undefined, profile, options })
      // Entra na tela já, sem esperar o poll.
      if (created?.id) setData((d) => ({ ...(d || {}), jobs: [created, ...((d?.jobs) || []).filter((j) => j.id !== created.id)] }))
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
    try { await api.portal.cancelJob(job.id); await load() } catch (e) { notify?.(e?.detail || e?.message || 'Não foi possível cancelar.') }
  }
  function startAssistir() {
    if (!window.confirm(
      'Registrar tempo reproduz os vídeos em ritmo real, na sua máquina, e credita o tempo no portal. ' +
      'Uma disciplina inteira pode levar horas — dá para cancelar a qualquer momento. Começar?'
    )) return
    create('assistir', { velocidade, do_zero: doZero })
  }

  return (
    <div className="card pp">
      {/* Cabeçalho: escopo + agentes */}
      <div className="pp-head">
        <div style={{ minWidth: 0 }}>
          <div className="t-bodyEmphasis">{title}</div>
          <span className="pp-agents" data-online={onlineAgents.length ? '' : undefined}>
            <span className="agent-dot" data-online={onlineAgents.length ? '' : undefined} />
            {onlineAgents.length
              ? `${onlineAgents.length} ${onlineAgents.length === 1 ? 'agente online' : 'agentes online'}`
              : 'Nenhum agente online'}
          </span>
        </div>
        <PressableScale onClick={load} className="pp-refresh" aria-label="Recarregar a fila" title="Recarregar">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36" /><path d="M21 4v5h-5" /></svg>
        </PressableScale>
      </div>

      {loadError && <p className="pp-error">Não foi possível ler a fila do portal: {loadError}</p>}

      {/* Tarefa em andamento */}
      {job ? (
        <LiveJob job={job} agentsOnline={onlineAgents.length > 0} onCancel={cancel} />
      ) : (
        <>
          <div className="pp-actions">
            <PressableScale onClick={() => create('sync', {})} className="pp-action" disabled={busy}>
              <strong>Atualizar progresso</strong><span>Tempo registrado por aula</span>
            </PressableScale>
            <PressableScale onClick={() => create('files', { materiais: true, legendas: true })} className="pp-action" disabled={busy}>
              <strong>Buscar arquivos</strong><span>Materiais e legendas</span>
            </PressableScale>
            {allowAssistir && (
              <PressableScale onClick={() => setAssistOpen((o) => !o)} className="pp-action" disabled={busy} data-active={assistOpen || undefined} aria-expanded={assistOpen}>
                <strong>Registrar tempo</strong><span>Assiste em ritmo real</span>
              </PressableScale>
            )}
          </div>
          {busy && <p className="pp-note"><span className="pp-spinner" aria-hidden="true" /> Enviando para a fila…</p>}

          {/* Opções do "registrar tempo" (assistir) */}
          {allowAssistir && assistOpen && (() => {
            const est = assistirEstimateSeconds(lessons, { velocidade, doZero })
            return (
              <div className="pp-assist">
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
                <div className="pp-estimate">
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
                <PressableScale onClick={startAssistir} className="btn btn-primary btn-block" disabled={busy}>Começar a registrar</PressableScale>
              </div>
            )
          })()}

          {/* Última execução: continua à vista, com o resultado e o log */}
          {last && <LastJob job={last} open={openLog === last.id} onToggle={() => setOpenLog((o) => (o === last.id ? null : last.id))} />}
        </>
      )}

      {/* Atividade recente */}
      {history.length > 0 && (
        <div className="pp-history">
          <MetaLabel micro style={{ display: 'block', padding: '0 0 6px' }}>Atividade recente</MetaLabel>
          {history.map((j) => (
            <HistoryRow key={j.id} job={j} open={openLog === j.id} onToggle={() => setOpenLog((o) => (o === j.id ? null : j.id))} />
          ))}
        </div>
      )}

      <p className="pp-foot">
        As tarefas rodam numa máquina sua com <code>python fia_cli.py agente</code>. O cookie do portal fica só nessa máquina.
      </p>
    </div>
  )
}

/** Tarefa na fila ou rodando: estado, relógio, barra e log ao vivo. */
function LiveJob({ job, agentsOnline, onCancel }) {
  const logRef = useRef(null)
  const p = job.progress || {}
  const pct = typeof p.pct === 'number' ? Math.max(0, Math.min(100, Math.round(p.pct))) : null
  const running = job.status === 'rodando'
  const since = running ? job.started_at : job.created_at
  const elapsed = since ? Math.max(0, (Date.now() - new Date(since).getTime()) / 1000) : 0
  const beat = job.heartbeat_at ? Math.max(0, Math.round((Date.now() - new Date(job.heartbeat_at).getTime()) / 1000)) : null

  // O log cresce por baixo: mantém a rolagem no fim a cada atualização.
  useEffect(() => {
    const el = logRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [job.log_tail])

  return (
    <div className="pp-live" data-status={job.status} aria-live="polite">
      <div className="pp-live-head">
        {running ? <span className="pp-spinner" aria-hidden="true" /> : <span className="live-dot" aria-hidden="true" />}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="t-bodyEmphasis">
            {jobKindLabel(job.kind)} · {JOB_STATUS_LABEL[job.status] || job.status}
            {pct != null && running ? ` · ${pct}%` : ''}
          </div>
          <MetaLabel>
            {running ? `RODANDO HÁ ${clockLabel(elapsed)}` : `NA FILA HÁ ${clockLabel(elapsed)}`}
            {running && beat != null ? ` · SINAL ${beat < 5 ? 'AGORA' : `HÁ ${beat} S`}` : ''}
          </MetaLabel>
        </div>
        <PressableScale onClick={onCancel} className="chip" style={{ flexShrink: 0 }}>Cancelar</PressableScale>
      </div>

      <div className="meter pp-meter" data-indeterminate={pct == null ? '' : undefined}>
        <span style={{ width: pct == null ? undefined : `${pct}%` }} />
      </div>

      {!running && (
        <p className="pp-note">
          {agentsOnline
            ? 'Um agente está ligado — ele pega a tarefa em alguns segundos.'
            : <>Nenhum agente ligado. A tarefa começa quando você rodar <code>python fia_cli.py agente</code>.</>}
        </p>
      )}
      {running && p.disciplina && <p className="pp-note">Agora: {p.disciplina}</p>}

      <pre ref={logRef} className="job-log pp-log">{job.log_tail || (running ? 'Aguardando a saída do agente…' : 'O log aparece aqui quando a tarefa começar.')}</pre>
    </div>
  )
}

/** Última execução encerrada: resultado em uma linha, log a um toque. */
function LastJob({ job, open, onToggle }) {
  const resumo = jobResumoLabel(job.progress?.resumo)
  const when = job.finished_at || job.updated_at || job.created_at
  return (
    <div className="pp-last" data-status={job.status}>
      <div className="pp-last-head">
        <StatusMark status={job.status} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="t-bodyEmphasis">Última: {jobKindLabel(job.kind)} · {JOB_STATUS_LABEL[job.status] || job.status}</div>
          <MetaLabel>{[when && relativeFromNow(when), resumo].filter(Boolean).join(' · ')}</MetaLabel>
        </div>
        {(job.log_tail || job.error) && (
          <button type="button" className="pp-link" onClick={onToggle} aria-expanded={open}>{open ? 'Ocultar log' : 'Ver log'}</button>
        )}
      </div>
      {job.status === 'falhou' && job.error && <p className="pp-error" style={{ margin: '8px 0 0' }}>{job.error}</p>}
      {open && job.log_tail && <pre className="job-log">{job.log_tail}</pre>}
    </div>
  )
}

function HistoryRow({ job, open, onToggle }) {
  const resumo = jobResumoLabel(job.progress?.resumo)
  const when = job.finished_at || job.updated_at || job.created_at
  const hasDetail = !!(job.log_tail || job.error)
  return (
    <div className="pp-hrow">
      <button type="button" className="pp-hrow-btn" onClick={hasDetail ? onToggle : undefined} disabled={!hasDetail} aria-expanded={hasDetail ? open : undefined}>
        <StatusMark status={job.status} />
        <span className="pp-hrow-kind">{jobKindLabel(job.kind)}</span>
        <span className="pp-hrow-meta">{[JOB_STATUS_LABEL[job.status], resumo].filter(Boolean).join(' · ')}</span>
        <span className="pp-hrow-when">{when ? relativeFromNow(when) : ''}</span>
      </button>
      {open && (
        <>
          {job.error && <p className="pp-error" style={{ margin: '4px 0 0' }}>{job.error}</p>}
          {job.log_tail && <pre className="job-log">{job.log_tail}</pre>}
        </>
      )}
    </div>
  )
}

function StatusMark({ status }) {
  return (
    <span className="pp-mark" data-status={status} aria-hidden="true">
      {status === 'concluida' && <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round"><path d="M4 12l5 5L20 6" /></svg>}
      {status === 'falhou' && <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round"><path d="M12 6v8M12 18h.01" /></svg>}
      {status === 'cancelada' && <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round"><path d="M6 12h12" /></svg>}
    </span>
  )
}

/** Estado do portal numa pílula — para o cabeçalho das telas. Tocar leva ao painel. */
export function PortalActivityPill({ job, onClick }) {
  if (!job) return null
  const pct = typeof job.progress?.pct === 'number' ? Math.round(job.progress.pct) : null
  const running = job.status === 'rodando'
  return (
    <button type="button" className="pp-pill" onClick={onClick}>
      {running ? <span className="pp-spinner" aria-hidden="true" /> : <span className="live-dot" aria-hidden="true" />}
      <span>Portal · {jobKindLabel(job.kind)} · {running ? (pct != null ? `${pct}%` : 'rodando') : 'na fila'}</span>
      <span aria-hidden="true">›</span>
    </button>
  )
}
