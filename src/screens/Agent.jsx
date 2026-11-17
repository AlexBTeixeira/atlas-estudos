import { useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db.js'
import { api } from '../api/client.js'
import { pullDisciplines } from '../db/discipline-repo.js'
import {
  PROFILES, profileLabel, profileOf, disciplineName, compareDisciplines,
  isScheduledJob, jobKindLabel, jobScopeLabel, waitReason, whenLabel, schedulePresets,
  fromLocalInput, toLocalInput, assistirEstimateSeconds, hoursLabel, clockLabel, groupPlans, shortDayLabel
} from '../lib/disciplines.js'
import AssistirPlanner from '../components/AssistirPlanner.jsx'
import { relativeFromNow } from '../lib/time.js'
import { useApp } from '../state/store.jsx'
import { Screen, ScrollArea, ScreenHeader, MetaLabel, PressableScale, inputStyle } from '../components/primitives.jsx'
import { LiveJob, HistoryRow } from '../components/PortalPanel.jsx'

/**
 * Tela "Agente" — a fila do portal inteira, de todos os escopos e máquinas.
 *
 * O `PortalPanel` responde "o que está acontecendo NESTA disciplina"; esta tela
 * responde a pergunta da casa: o que a máquina está fazendo agora, o que vem
 * depois e por que ainda não começou. Por isso cada tarefa da fila diz o MOTIVO
 * da espera (`waitReason`) — a fila é uma por perfil, e um "registrar tempo" de
 * três horas na PUCRS segura tudo o que é PUCRS atrás dele, sem que nada na
 * lista diga isso.
 *
 * Agendar não é recorrência: é "segure até tal hora". Na hora marcada a tarefa
 * entra no FIM da fila (a ordem do servidor é run_after ?? created_at), então
 * agendar para as 22h não fura quem já estava esperando às 22h.
 *
 * Mora na aba "Mais" (NAV_ALIAS) porque é ferramenta, não destino diário — e
 * uma oitava aba na barra de baixo não cabe no telefone.
 */
const POLL_RUNNING_MS = 4000
const POLL_QUEUED_MS = 8000
const POLL_IDLE_MS = 20000

export default function AgentScreen() {
  const { notify, setTab } = useApp()
  const [data, setData] = useState(null) // { active, recent, agents, config, now }
  const [loadError, setLoadError] = useState('')
  const [openLog, setOpenLog] = useState(null)
  const [editing, setEditing] = useState(null) // id da tarefa com o seletor de horário aberto
  // Atalho "Registrar tempo espaçado": abre o formulário já no modo certo.
  const [preset, setPreset] = useState(null) // { kind, when, n }
  const addRef = useRef(null)
  function planejar() {
    setPreset({ kind: 'assistir', when: 'plan', n: Date.now() })
    setTimeout(() => addRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50)
  }
  const [, setTick] = useState(0)
  const timer = useRef(null)
  const lastRunning = useRef('')

  async function load() {
    try {
      const d = await api.portal.overview()
      setData(d)
      setLoadError('')
      // Uma tarefa terminou desde a última leitura: as aulas no Dexie estão atrás.
      const running = (d.active || []).filter((j) => j.status === 'rodando').map((j) => j.id).join(',')
      if (lastRunning.current && lastRunning.current !== running) pullDisciplines()
      lastRunning.current = running
    } catch (e) {
      setLoadError(e?.detail || e?.message || 'Não foi possível ler a fila do portal.')
    }
  }

  useEffect(() => { load(); return () => clearTimeout(timer.current) }, [])

  const active = data?.active || []
  const agents = data?.agents || []
  const running = active.filter((j) => j.status === 'rodando')
  const queued = active.filter((j) => j.status === 'fila' && !isScheduledJob(j))
  const scheduled = active.filter((j) => isScheduledJob(j)).sort((a, b) => (a.run_after < b.run_after ? -1 : 1))
  // Planos espaçados aparecem como UM bloco (resumo + cancelar tudo); as
  // agendadas avulsas continuam uma por linha.
  const plans = groupPlans(scheduled)
  const looseScheduled = scheduled.filter((j) => !j.options?.plan_id)
  const recent = data?.recent || []
  const onlineAgents = agents.filter((a) => a.online)

  useEffect(() => {
    clearTimeout(timer.current)
    timer.current = setTimeout(load, running.length ? POLL_RUNNING_MS : queued.length ? POLL_QUEUED_MS : POLL_IDLE_MS)
    return () => clearTimeout(timer.current)
  }, [data])

  // Relógios (rodando há, sinal, previsão) andam a cada segundo só quando há o que contar.
  useEffect(() => {
    if (!running.length && !queued.length) return
    const t = setInterval(() => setTick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [running.length, queued.length])

  async function act(fn, ok) {
    try { await fn(); if (ok) notify(ok) } catch (e) { notify(e?.detail || e?.message || 'Não deu certo.') }
    setEditing(null)
    await load()
  }
  const cancel = (j) => act(() => api.portal.cancelJob(j.id), j.status === 'rodando' ? 'Pedido de parada enviado ao agente.' : 'Tarefa tirada da fila.')
  const cancelPlan = (p) => {
    if (!window.confirm(`Tirar da fila as ${p.jobs.length} aula(s) ainda não iniciadas deste plano?`)) return
    act(() => api.portal.cancelPlan(p.id), 'Plano cancelado.')
  }
  const runNow = (j) => act(() => api.portal.rescheduleJob(j.id, null), 'Foi para o fim da fila.')
  const reschedule = (j, iso) => act(() => api.portal.rescheduleJob(j.id, iso), `Agendada para ${whenLabel(iso)}.`)
  async function clearHistory() {
    if (!window.confirm('Apagar o histórico das tarefas encerradas? A fila e o que está rodando não são afetados.')) return
    act(() => api.portal.clearFinished(), 'Histórico limpo.')
  }

  return (
    <Screen>
      <ScreenHeader
        kicker="Portal das faculdades"
        title="Agente"
        right={
          <PressableScale onClick={load} className="pp-refresh" aria-label="Recarregar a fila" title="Recarregar">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36" /><path d="M21 4v5h-5" /></svg>
          </PressableScale>
        }
      />
      <ScrollArea>
        <button type="button" className="pp-link ag-back" onClick={() => setTab('more')}>‹ Mais</button>

        {loadError && <p className="pp-error" style={{ marginBottom: 'var(--space-md)' }}>Não foi possível ler a fila: {loadError}</p>}

        <div className="ag-grid">
          <div className="ag-col">
            {/* ---- Agora ---- */}
            <section className="section">
              <MetaLabel style={{ display: 'block', marginBottom: 'var(--space-xs)' }}>Agora</MetaLabel>
              {running.length ? running.map((j) => (
                <div key={j.id} className="card ag-now">
                  <div className="ag-scope">
                    <span className="t-bodyEmphasis">{jobScopeLabel(j)}</span>
                    <MetaLabel micro>{agentName(agents, j.agent_id)}</MetaLabel>
                  </div>
                  <LiveJob job={j} agentsOnline onCancel={() => cancel(j)} />
                </div>
              )) : (
                <div className="card ag-idle">
                  <span className="agent-dot" data-online={onlineAgents.length ? '' : undefined} />
                  <div style={{ minWidth: 0 }}>
                    <div className="t-bodyEmphasis">{data ? 'Nada rodando' : 'Lendo a fila…'}</div>
                    <p className="pp-note">
                      {!data ? '' : onlineAgents.length
                        ? (queued.length ? 'Um agente está ligado e vai pegar a próxima tarefa em segundos.' : 'O agente está ligado e esperando trabalho.')
                        : <>Nenhuma máquina ligada. As tarefas esperam até um <code>fia_cli.py agente</code> se conectar.</>}
                    </p>
                  </div>
                </div>
              )}
            </section>

            {/* ---- Atalho: registrar tempo espaçado ---- */}
            <section className="section">
              <div className="card ag-plan-cta">
                <div style={{ minWidth: 0 }}>
                  <div className="t-bodyEmphasis">Registrar tempo espaçado</div>
                  <p className="pp-note">Uma aula por vez, em dias e horários sorteados — com prévia antes de agendar.</p>
                </div>
                <PressableScale className="btn btn-primary" onClick={planejar}>Planejar</PressableScale>
              </div>
            </section>

            {/* ---- Fila ---- */}
            <section className="section">
              <div className="ag-head">
                <MetaLabel>Fila{queued.length ? ` · ${queued.length}` : ''}</MetaLabel>
              </div>
              {queued.length ? (
                <ol className="card is-rows ag-list">
                  {queued.map((j, i) => (
                    <QueueRow
                      key={j.id} job={j} pos={i + 1}
                      reason={waitReason(j, { active, agents })}
                      editing={editing === j.id}
                      onEdit={() => setEditing((e) => (e === j.id ? null : j.id))}
                      onSchedule={(iso) => reschedule(j, iso)}
                      onCancel={() => cancel(j)}
                    />
                  ))}
                </ol>
              ) : (
                <p className="pp-note ag-empty">Fila vazia. O que você adicionar entra aqui, na ordem.</p>
              )}
            </section>

            {/* ---- Agendadas ---- */}
            {scheduled.length > 0 && (
              <section className="section">
                <div className="ag-head"><MetaLabel>Agendadas · {scheduled.length}</MetaLabel></div>
                <ol className="card is-rows ag-list">
                  {plans.map((p) => (
                    <PlanGroup key={p.id} plan={p} editing={editing}
                      onEdit={(j) => setEditing((e) => (e === j.id ? null : j.id))}
                      onSchedule={reschedule} onRunNow={runNow} onCancel={cancel} onCancelPlan={() => cancelPlan(p)} />
                  ))}
                  {looseScheduled.map((j) => (
                    <QueueRow
                      key={j.id} job={j}
                      reason={`Entra no fim da fila ${whenLabel(j.run_after)}`}
                      editing={editing === j.id}
                      onEdit={() => setEditing((e) => (e === j.id ? null : j.id))}
                      onSchedule={(iso) => reschedule(j, iso)}
                      onRunNow={() => runNow(j)}
                      onCancel={() => cancel(j)}
                    />
                  ))}
                </ol>
              </section>
            )}
          </div>

          <div className="ag-col">
            {/* ---- Adicionar ---- */}
            <section className="section" ref={addRef}>
              <MetaLabel style={{ display: 'block', marginBottom: 'var(--space-xs)' }}>Adicionar</MetaLabel>
              <AddJob config={data?.config || {}} onlineAgents={onlineAgents} activeJobs={active} notify={notify} onCreated={load} preset={preset} />
            </section>

            {/* ---- Máquinas ---- */}
            <section className="section">
              <MetaLabel style={{ display: 'block', marginBottom: 'var(--space-xs)' }}>Máquinas</MetaLabel>
              {agents.length ? (
                <div className="card is-rows">
                  {agents.map((a) => (
                    <AgentRow key={a.id} agent={a} job={active.find((j) => j.id === a.current_job_id && j.status === 'rodando')}
                      onForget={() => act(() => api.portal.forgetAgent(a.id), 'Máquina esquecida.')} />
                  ))}
                </div>
              ) : (
                <p className="pp-note ag-empty">Nenhuma máquina se apresentou ainda. Rode <code>python fia_cli.py agente</code> no projeto <code>pos</code>.</p>
              )}
            </section>

            {/* ---- Histórico ---- */}
            <section className="section">
              <div className="ag-head">
                <MetaLabel>Histórico</MetaLabel>
                {recent.length > 0 && <button type="button" className="pp-link" onClick={clearHistory}>Limpar</button>}
              </div>
              {recent.length ? (
                <div className="card ag-history">
                  {recent.map((j) => (
                    <HistoryRow key={j.id} job={j} scope={jobScopeLabel(j)} open={openLog === j.id}
                      onToggle={() => setOpenLog((o) => (o === j.id ? null : j.id))} />
                  ))}
                </div>
              ) : (
                <p className="pp-note ag-empty">Nada encerrado ainda.</p>
              )}
            </section>
          </div>
        </div>
      </ScrollArea>
    </Screen>
  )
}

/** Um plano espaçado: resumo de uma linha; aberto, mostra cada aula agendada. */
function PlanGroup({ plan, editing, onEdit, onSchedule, onRunNow, onCancel, onCancelPlan }) {
  const [open, setOpen] = useState(false)
  const next = plan.jobs[0]
  return (
    <li className="ag-plan">
      <div className="ag-plan-head">
        <span className="ag-pos" data-scheduled="" aria-hidden="true"><ClockIcon /></span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="t-bodyEmphasis">Registrar tempo espaçado <span className="ag-opts">· {plan.jobs.length} aula{plan.jobs.length === 1 ? '' : 's'}</span></div>
          <div className="ag-row-scope">{plan.label || jobScopeLabel(next)}</div>
          <MetaLabel micro>
            {shortDayLabel(plan.first)} → {shortDayLabel(plan.last)} · a próxima {whenLabel(next.run_after)}
          </MetaLabel>
        </div>
      </div>
      <div className="ag-row-actions">
        <button type="button" className="chip" onClick={() => setOpen((o) => !o)} data-active={open || undefined}>{open ? 'Fechar' : 'Ver aulas'}</button>
        <button type="button" className="chip" onClick={onCancelPlan}>Cancelar plano</button>
      </div>
      {open && (
        <ol className="ag-list">
          {plan.jobs.map((j) => (
            <QueueRow key={j.id} job={j}
              reason={`Entra no fim da fila ${whenLabel(j.run_after)}`}
              editing={editing === j.id}
              onEdit={() => onEdit(j)}
              onSchedule={(iso) => onSchedule(j, iso)}
              onRunNow={() => onRunNow(j)}
              onCancel={() => onCancel(j)}
            />
          ))}
        </ol>
      )}
    </li>
  )
}

const agentName = (agents, id) => agents.find((a) => a.id === id)?.name || (id ? `máquina ${String(id).slice(0, 6)}` : '')

/** Uma tarefa esperando: posição, o quê, onde e POR QUE ainda não começou. */
function QueueRow({ job, pos, reason, editing, onEdit, onSchedule, onRunNow, onCancel }) {
  const waited = Math.max(0, (Date.now() - new Date(job.run_after || job.created_at).getTime()) / 1000)
  const opts = jobOptionsLabel(job)
  return (
    <li className="ag-row">
      <div className="ag-row-main">
        <span className="ag-pos" data-scheduled={pos ? undefined : ''} aria-hidden="true">
          {pos || <ClockIcon />}
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="t-bodyEmphasis">{jobKindLabel(job.kind)}{opts ? <span className="ag-opts"> · {opts}</span> : null}</div>
          <div className="ag-row-scope">{jobScopeLabel(job)}</div>
          <MetaLabel micro>{pos ? `${reason} · na fila há ${clockLabel(waited)}` : reason}</MetaLabel>
        </div>
      </div>
      <div className="ag-row-actions">
        {onRunNow && <button type="button" className="chip" onClick={onRunNow}>Rodar agora</button>}
        <button type="button" className="chip" onClick={onEdit} data-active={editing || undefined}>{pos ? 'Agendar' : 'Mudar horário'}</button>
        <button type="button" className="chip" onClick={onCancel}>Tirar</button>
      </div>
      {editing && (
        <div className="ag-row-picker">
          <SchedulePicker initial={job.run_after} confirmLabel="Agendar" onConfirm={onSchedule} />
        </div>
      )}
    </li>
  )
}

function jobOptionsLabel(j) {
  const o = j.options || {}
  if (j.kind === 'assistir') return `${o.velocidade || 1}×${o.do_zero ? ' · do zero' : ''}`
  if (j.kind === 'files') {
    const what = [o.materiais !== false && 'materiais', o.legendas !== false && 'legendas'].filter(Boolean)
    return what.length === 2 ? '' : what.join(' + ')
  }
  return ''
}

/** Uma máquina: online ou não, o que atende e o que está fazendo. */
function AgentRow({ agent, job, onForget }) {
  return (
    <div className="ag-agent">
      <span className="agent-dot" data-online={agent.online ? '' : undefined} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="t-bodyEmphasis">{agent.name}</div>
        <MetaLabel micro>
          {(agent.profiles || []).map(profileLabel).join(' + ') || 'sem perfil'}
          {String(agent.version || '').endsWith('+reserva') && ' · reserva'}
          {' · '}
          {agent.online ? (job ? `rodando ${jobKindLabel(job.kind).toLowerCase()}` : 'livre') : `visto ${relativeFromNow(agent.last_seen_at)}`}
        </MetaLabel>
      </div>
      {!agent.online && <button type="button" className="pp-link" onClick={onForget}>Esquecer</button>}
    </div>
  )
}

/** Atalhos de horário + campo livre. Devolve ISO (UTC) no `onConfirm`. */
function SchedulePicker({ initial, confirmLabel, onConfirm, onChange }) {
  const presets = useMemo(() => schedulePresets(new Date()), [])
  const [value, setValue] = useState(() => toLocalInput(initial || presets[0]?.at || new Date(Date.now() + 3600000)))
  const iso = fromLocalInput(value)
  const valid = iso && new Date(iso).getTime() > Date.now() + 60000
  useEffect(() => { onChange?.(valid ? iso : null) }, [value])

  return (
    <div className="ag-picker">
      <div className="ag-presets">
        {presets.map((p) => (
          <button key={p.key} type="button" className="chip" data-active={value === toLocalInput(p.at) || undefined}
            onClick={() => setValue(toLocalInput(p.at))}>{p.label}</button>
        ))}
      </div>
      <div className="ag-picker-row">
        <input type="datetime-local" value={value} onChange={(e) => setValue(e.target.value)} style={{ ...inputStyle, padding: '9px 12px' }} aria-label="Data e hora (Brasília)" />
        {onConfirm && (
          <PressableScale className="btn btn-primary" disabled={!valid} onClick={() => valid && onConfirm(iso)}>{confirmLabel}</PressableScale>
        )}
      </div>
      {!valid && <MetaLabel micro>Escolha um horário no futuro.</MetaLabel>}
    </div>
  )
}

/**
 * Formulário "adicionar à fila": o quê (tipo), onde (curso inteiro ou uma
 * disciplina de um perfil) e quando (fim da fila agora, ou agendado).
 */
function AddJob({ config, onlineAgents, activeJobs, notify, onCreated, preset }) {
  const [kind, setKind] = useState('sync')
  const [target, setTarget] = useState('') // 'p:<perfil>' | 'd:<id>'
  const [when, setWhen] = useState('now') // 'now' | 'later' | 'plan' (só no registrar tempo)
  const [runAfter, setRunAfter] = useState(null)
  const [velocidade, setVelocidade] = useState(2)
  const [doZero, setDoZero] = useState(false)
  const [materiais, setMateriais] = useState(true)
  const [legendas, setLegendas] = useState(true)
  const [busy, setBusy] = useState(false)
  const [planProfile, setPlanProfile] = useState('ambas') // no "Espaçar": 'fia' | 'pucrs' | 'ambas'

  const disciplines = useLiveQuery(
    () => db.disciplines.toArray().then((l) => l.filter((d) => profileOf(d)).sort(compareDisciplines)), [], []
  )
  const discId = target.startsWith('d:') ? target.slice(2) : null
  const lessons = useLiveQuery(
    () => (discId ? db.discipline_lessons.where('discipline_id').equals(discId).toArray() : []), [discId], []
  )
  const linked = PROFILES.filter((p) => config[p.value])

  // Alvo padrão: o primeiro perfil ligado a um curso (ou a primeira disciplina,
  // no "registrar tempo", que não roda para o curso inteiro).
  useEffect(() => {
    if (!preset) return
    setKind(preset.kind)
    setWhen(preset.when)
  }, [preset?.n])

  useEffect(() => {
    const isCourse = target.startsWith('p:')
    if (kind !== 'assistir' && when === 'plan') setWhen('now')
    // "Datas" lê o cronograma do CURSO: não existe por disciplina.
    if (kind === 'agenda' && !isCourse) {
      const d = disciplines.find((x) => `d:${x.id}` === target)
      const p = (d && profileOf(d)) || linked[0]?.value
      if (p) setTarget(`p:${p}`)
    }
    // O curso inteiro só vale no registrar tempo ESPAÇADO (uma tarefa por aula).
    if (kind === 'assistir' && when !== 'plan' && (isCourse || !target)) setTarget(disciplines[0] ? `d:${disciplines[0].id}` : '')
    else if (!target) setTarget(linked[0] ? `p:${linked[0].value}` : disciplines[0] ? `d:${disciplines[0].id}` : '')
  }, [kind, when, disciplines.length, linked.length])

  const disc = discId ? disciplines.find((d) => d.id === discId) : null
  const profile = disc ? profileOf(disc) : target.startsWith('p:') ? target.slice(2) : null
  const serving = onlineAgents.some((a) => (a.profiles || []).includes(profile))
  const est = kind === 'assistir' ? assistirEstimateSeconds(lessons, { velocidade, doZero }) : 0
  // Disciplinas candidatas do plano espaçado: as da faculdade escolhida (ou das
  // duas). O planejador mostra só as que têm tempo a registrar e a pessoa marca.
  const planDiscs = disciplines.filter((d) => (planProfile === 'ambas' ? !!config[profileOf(d)] : profileOf(d) === planProfile))
  const isPlan = kind === 'assistir' && when === 'plan'
  const canSubmit = !!profile && !busy && (when === 'now' || !!runAfter) && (kind !== 'files' || materiais || legendas)

  async function submit() {
    if (!canSubmit) return
    if (kind === 'assistir' && !window.confirm(
      'Registrar tempo reproduz os vídeos em ritmo real, na máquina do agente, e credita o tempo no portal. ' +
      'Enquanto roda, as outras tarefas deste perfil esperam. Pôr na fila?'
    )) return
    const options = kind === 'assistir' ? { velocidade, do_zero: doZero }
      : kind === 'files' ? { materiais, legendas } : {}
    setBusy(true)
    try {
      await api.portal.createJob({
        kind, profile, discipline_id: discId || undefined, options,
        run_after: when === 'later' ? runAfter : undefined
      })
      notify(when === 'later'
        ? `Agendada para ${whenLabel(runAfter)}.`
        : serving ? 'No fim da fila.' : 'No fim da fila — começa quando uma máquina deste perfil ligar.')
      await onCreated()
    } catch (e) {
      notify(e?.detail || e?.message || 'Não foi possível enfileirar.')
    } finally { setBusy(false) }
  }

  if (!linked.length && !disciplines.length) {
    return (
      <div className="card ag-add">
        <p className="pp-note">
          Nenhuma faculdade está ligada a um curso ainda. Em <strong>Mais → Portal</strong>, escolha o curso de cada
          perfil (FIA, PUCRS) — é para lá que o progresso lido vai.
        </p>
      </div>
    )
  }

  return (
    <div className="card ag-add">
      <div className="seg ag-seg" role="radiogroup" aria-label="Tipo de tarefa">
        {[['sync', 'Progresso'], ['files', 'Arquivos'], ['agenda', 'Datas'], ['assistir', 'Registrar tempo']].map(([k, label]) => (
          <button key={k} type="button" role="radio" aria-checked={kind === k} className="seg-item" data-on={kind === k || undefined} onClick={() => setKind(k)}>{label}</button>
        ))}
      </div>

      {!isPlan && <label className="ag-field">
        <MetaLabel micro>Onde</MetaLabel>
        <select value={target} onChange={(e) => setTarget(e.target.value)} style={inputStyle}>
          {!target && <option value="">Escolha…</option>}
          {PROFILES.map((p) => {
            const discs = disciplines.filter((d) => profileOf(d) === p.value)
            if (!config[p.value] && !discs.length) return null
            return (
              <optgroup key={p.value} label={p.label}>
                {config[p.value] && (
                  <option value={`p:${p.value}`} disabled={kind === 'assistir' && when !== 'plan'}>
                    Curso inteiro{kind === 'assistir' && when !== 'plan' ? ' (só espaçado)' : ''}
                  </option>
                )}
                {discs.map((d) => <option key={d.id} value={`d:${d.id}`} disabled={kind === 'agenda'}>{disciplineName(d)}</option>)}
              </optgroup>
            )
          })}
        </select>
      </label>}

      {kind === 'files' && (
        <div className="ag-checks">
          <label><input type="checkbox" checked={materiais} onChange={(e) => setMateriais(e.target.checked)} /> Materiais (PDFs)</label>
          <label><input type="checkbox" checked={legendas} onChange={(e) => setLegendas(e.target.checked)} /> Legendas</label>
        </div>
      )}

      {kind === 'assistir' && (
        <div className="ag-assist">
          <div className="ag-presets">
            {[1, 1.5, 2, 3].map((v) => (
              <button key={v} type="button" className="chip" data-active={velocidade === v} onClick={() => setVelocidade(v)}>{v}×</button>
            ))}
          </div>
          <label className="ag-checks"><span><input type="checkbox" checked={doZero} onChange={(e) => setDoZero(e.target.checked)} /> Reassistir do zero</span></label>
          {when !== 'plan' && (
            <MetaLabel micro>
              {est > 0 ? `~${hoursLabel(est)} de máquina ocupada a ${velocidade}×`
                : lessons.length ? 'Tudo já registrado nesta disciplina' : 'Atualize o progresso dela antes para estimar o tempo'}
            </MetaLabel>
          )}
        </div>
      )}

      <div className="ag-field">
        <MetaLabel micro>Quando</MetaLabel>
        <div className="seg ag-seg" role="radiogroup" aria-label="Quando rodar">
          <button type="button" role="radio" aria-checked={when === 'now'} className="seg-item" data-on={when === 'now' || undefined} onClick={() => setWhen('now')}>No fim da fila</button>
          <button type="button" role="radio" aria-checked={when === 'later'} className="seg-item" data-on={when === 'later' || undefined} onClick={() => setWhen('later')}>Agendar</button>
          {kind === 'assistir' && (
            <button type="button" role="radio" aria-checked={when === 'plan'} className="seg-item" data-on={when === 'plan' || undefined} onClick={() => setWhen('plan')}>Espaçar</button>
          )}
        </div>
        {when === 'later' && <SchedulePicker onChange={setRunAfter} />}
        {when === 'plan' && <MetaLabel micro>Uma tarefa por aula, espalhadas em dias e horários diferentes</MetaLabel>}
      </div>

      {isPlan && (
        <>
          {linked.length > 1 && (
            <div className="ag-field">
              <MetaLabel micro>Faculdade</MetaLabel>
              <div className="seg ag-seg" role="radiogroup" aria-label="Faculdade">
                {[...linked.map((p) => [p.value, p.label]), ['ambas', 'As duas']].map(([v, l]) => (
                  <button key={v} type="button" role="radio" aria-checked={planProfile === v} className="seg-item"
                    data-on={planProfile === v || undefined} onClick={() => setPlanProfile(v)}>{l}</button>
                ))}
              </div>
            </div>
          )}
          <AssistirPlanner key={planProfile} disciplines={planDiscs} velocidade={velocidade} doZero={doZero}
            notify={notify} onDone={onCreated} activeJobs={activeJobs} />
        </>
      )}

      {!isPlan && profile && !serving && (
        <p className="pp-note">Nenhuma máquina online atende {profileLabel(profile)} agora — a tarefa espera na fila.</p>
      )}

      {when !== 'plan' && <PressableScale className="btn btn-primary btn-block" disabled={!canSubmit} onClick={submit}>
        {busy ? 'Enviando…' : when === 'later' ? (runAfter ? `Agendar para ${whenLabel(runAfter)}` : 'Agendar') : 'Pôr no fim da fila'}
      </PressableScale>}
    </div>
  )
}

function ClockIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" />
    </svg>
  )
}
