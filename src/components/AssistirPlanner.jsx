import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db.js'
import { api } from '../api/client.js'
import {
  PLAN_WINDOWS, pendingAulas, planAssistirSlots, whenLabel, hoursLabel, disciplineName, profileLabel, profileOf
} from '../lib/disciplines.js'
import { MetaLabel, PressableScale, inputStyle } from './primitives.jsx'

/**
 * "Registrar tempo" ESPAÇADO: em vez de uma tarefa que assiste a disciplina
 * inteira de uma vez, uma tarefa por aula, cada uma num dia e num horário.
 *
 * Os horários são calculados aqui (`planAssistirSlots`, puro) e mostrados
 * ANTES de confirmar — quem agenda vê exatamente quando cada aula vai tocar e
 * pode sortear de novo. O servidor só valida e grava (`POST /portal/plans`).
 *
 * Usado no painel da disciplina (uma disciplina) e na tela Agente (uma
 * disciplina ou o curso inteiro de um perfil).
 */
const RITMOS = [
  { value: 1, label: 'Todo dia' },
  { value: 2, label: 'Dia sim, dia não' },
  { value: 3, label: 'A cada 3 dias' }
]
const PREVIEW_ROWS = 6

function dayKeySP(d) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
}

export default function AssistirPlanner({ disciplines, velocidade = 2, doZero = false, notify, onDone, targetAgentId, activeJobs = [] }) {
  const today = dayKeySP(new Date())
  const tomorrow = dayKeySP(new Date(Date.now() + 86400000))
  const [startDay, setStartDay] = useState(tomorrow)
  const [windowKey, setWindowKey] = useState('noite')
  const [perDay, setPerDay] = useState(1)
  const [everyDays, setEveryDays] = useState(1)
  const [skipWeekends, setSkipWeekends] = useState(false)
  const [seed, setSeed] = useState(() => Math.floor(Math.random() * 1e9))
  const [showAll, setShowAll] = useState(false)
  const [busy, setBusy] = useState(false)

  const ids = (disciplines || []).map((d) => d.id).join(',')
  const lessonsByDisc = useLiveQuery(async () => {
    const list = ids ? await db.discipline_lessons.where('discipline_id').anyOf(ids.split(',')).toArray() : []
    const by = {}
    for (const l of list) (by[l.discipline_id] ||= []).push(l)
    return by
  }, [ids], {})

  // Aula que já tem "registrar tempo" ativo (na fila, agendado ou rodando)
  // fica fora da prévia — o servidor pularia, e a prévia tem de ser o que vai
  // de fato para a fila. Tarefa da disciplina INTEIRA tira a disciplina toda.
  const busyKey = (activeJobs || []).filter((j) => j.kind === 'assistir' && (j.status === 'fila' || j.status === 'rodando'))
    .map((j) => (j.options?.aula ? `a:${j.options.aula}` : `d:${j.discipline_id}`)).sort().join(',')
  const aulas = useMemo(() => {
    const busy = new Set(busyKey ? busyKey.split(',') : [])
    return pendingAulas(disciplines, lessonsByDisc, { velocidade, doZero })
      .filter((a) => !busy.has(`a:${a.lesson.item_id}`) && !busy.has(`d:${a.discipline.id}`))
  }, [lessonsByDisc, ids, velocidade, doZero, busyKey])
  const win = PLAN_WINDOWS.find((w) => w.key === windowKey) || PLAN_WINDOWS[0]
  const { slots, unplaced } = useMemo(
    () => planAssistirSlots(aulas, { startDay, window: win, perDay, everyDays, skipWeekends, seed }),
    [aulas, startDay, windowKey, perDay, everyDays, skipWeekends, seed]
  )
  const totalEst = slots.reduce((s, a) => s + a.est, 0)
  const days = new Set(slots.map((s) => dayKeySP(new Date(s.at)))).size

  const label = disciplines?.length === 1
    ? `${profileLabel(profileOf(disciplines[0]))} · ${disciplineName(disciplines[0])}`
    : `${profileLabel(profileOf(disciplines?.[0]))} · ${disciplines?.length || 0} disciplinas`

  async function submit() {
    if (!slots.length || busy) return
    if (!window.confirm(
        `Agendar ${slots.length} aula(s) em ${days} dia(s), de ${whenLabel(slots[0].at)} a ${whenLabel(slots[slots.length - 1].at)}? ` +
        'Cada uma roda na máquina do agente no horário marcado e credita o tempo no portal. Dá para cancelar o plano inteiro na tela Agente.'
      )) return
    setBusy(true)
    try {
      const r = await api.portal.createPlan({
        label,
        target_agent_id: targetAgentId || undefined,
        options: { velocidade, do_zero: doZero },
        items: slots.map((s) => ({
          discipline_id: s.discipline.id,
          aula: s.lesson.item_id,
          aula_titulo: s.lesson.title,
          run_after: s.at
        }))
      })
      notify?.(r.skipped
        ? `${r.created} aula(s) agendada(s) · ${r.skipped} já tinham tarefa na fila.`
        : `${r.created} aula(s) agendada(s), de ${whenLabel(slots[0].at)} a ${whenLabel(slots[slots.length - 1].at)}.`)
      onDone?.(r)
    } catch (e) {
      notify?.(e?.detail || e?.message || 'Não foi possível agendar o plano.')
    } finally { setBusy(false) }
  }

  if (!aulas.length) {
    return (
      <p className="pp-note">
        {Object.keys(lessonsByDisc || {}).length
          ? 'Nada a registrar: as aulas já passaram de 95% ou já têm tarefa na fila.'
          : 'Sem aulas lidas ainda — rode "Atualizar progresso" antes, para o plano saber o que falta.'}
      </p>
    )
  }

  const visible = showAll ? slots : slots.slice(0, PREVIEW_ROWS)

  return (
    <div className="plan">
      <div className="ag-field">
        <MetaLabel micro>Começar</MetaLabel>
        <div className="ag-presets">
          <button type="button" className="chip" data-active={startDay === today || undefined} onClick={() => setStartDay(today)}>Hoje</button>
          <button type="button" className="chip" data-active={startDay === tomorrow || undefined} onClick={() => setStartDay(tomorrow)}>Amanhã</button>
          <input type="date" value={startDay} min={today} onChange={(e) => e.target.value && setStartDay(e.target.value)}
            style={{ ...inputStyle, padding: '5px 10px', width: 'auto', fontSize: 13 }} aria-label="Dia de início" />
        </div>
      </div>

      <div className="ag-field">
        <MetaLabel micro>Horário de início</MetaLabel>
        <div className="seg ag-seg" role="radiogroup" aria-label="Faixa do dia">
          {PLAN_WINDOWS.map((w) => (
            <button key={w.key} type="button" role="radio" aria-checked={windowKey === w.key} className="seg-item"
              data-on={windowKey === w.key || undefined} onClick={() => setWindowKey(w.key)} title={w.hint}>
              {w.label}
            </button>
          ))}
        </div>
        <MetaLabel micro>{win.hint} · minuto sorteado em cada dia</MetaLabel>
      </div>

      <div className="plan-row">
        <div className="ag-field">
          <MetaLabel micro>Até quantas aulas por dia</MetaLabel>
          <div className="ag-presets">
            {[1, 2, 3].map((n) => (
              <button key={n} type="button" className="chip" data-active={perDay === n || undefined} onClick={() => setPerDay(n)}>{n}</button>
            ))}
          </div>
        </div>
        <div className="ag-field">
          <MetaLabel micro>Ritmo</MetaLabel>
          <div className="ag-presets">
            {RITMOS.map((r) => (
              <button key={r.value} type="button" className="chip" data-active={everyDays === r.value || undefined} onClick={() => setEveryDays(r.value)}>{r.label}</button>
            ))}
          </div>
        </div>
      </div>
      <label className="ag-checks"><span><input type="checkbox" checked={skipWeekends} onChange={(e) => setSkipWeekends(e.target.checked)} /> Pular sábados e domingos</span></label>

      {/* Prévia: exatamente o que vai para a fila */}
      <div className="plan-preview">
        <div className="plan-summary">
          <span className="t-bodyEmphasis">{slots.length} aula{slots.length === 1 ? '' : 's'} em {days} dia{days === 1 ? '' : 's'}</span>
          <MetaLabel micro>~{hoursLabel(totalEst)} de máquina no total, a {velocidade}×</MetaLabel>
        </div>
        <ol className="plan-list">
          {visible.map((s) => (
            <li key={s.lesson.id || s.lesson.item_id}>
              <span className="plan-when">{whenLabel(s.at)}</span>
              <span className="plan-what">
                {disciplines.length > 1 && <span className="plan-disc">{String(s.discipline.number ?? '').padStart(2, '0')} · </span>}
                {s.lesson.title}
              </span>
              <span className="plan-est">{hoursLabel(s.est)}</span>
            </li>
          ))}
        </ol>
        {slots.length > PREVIEW_ROWS && (
          <button type="button" className="pp-link" onClick={() => setShowAll((v) => !v)}>
            {showAll ? 'Mostrar menos' : `Ver as ${slots.length} aulas`}
          </button>
        )}
        {unplaced > 0 && (
          <p className="pp-note">{unplaced} aula(s) ficaram de fora: passariam de ~3 meses à frente, o limite da agenda. Aumente as aulas por dia ou o ritmo.</p>
        )}
      </div>

      <div className="plan-actions">
        <button type="button" className="chip" onClick={() => setSeed((s) => s + 1)}>Sortear outros horários</button>
        <PressableScale className="btn btn-primary" disabled={!slots.length || busy} onClick={submit}>
          {busy ? 'Agendando…' : `Agendar ${slots.length} aula${slots.length === 1 ? '' : 's'}`}
        </PressableScale>
      </div>
    </div>
  )
}
