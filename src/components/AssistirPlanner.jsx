import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db.js'
import { api } from '../api/client.js'
import {
  PLAN_WINDOWS, pendingAulas, planAssistirSlots, whenLabel, hoursLabel, disciplineName, profileLabel, profileOf, lessonStats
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
 * Usado no painel da disciplina (uma disciplina) e na tela Agente (várias, de
 * um perfil ou dos dois). Só aparecem as disciplinas com tempo a registrar; a
 * pessoa marca quais entram (e, abrindo uma, quais aulas) — todas as aulas
 * marcadas vão para o MESMO plano, em sequência, espalhadas pelos dias.
 */
const RITMOS = [
  { value: 1, label: 'Todo dia' },
  { value: 2, label: 'Dia sim, dia não' },
  { value: 3, label: 'A cada 3 dias' }
]
const PREVIEW_ROWS = 6
/** Disciplina com isto ou mais do vídeo já registrado não é pendente (o que sobra são frações de parte). */
const PENDING_BELOW = 0.9

function dayKeySP(d) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
}

export default function AssistirPlanner({ disciplines, velocidade = 2, doZero = false, notify, onDone, targetAgentId, activeJobs = [], selectAll = false }) {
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
  // Seleção: disciplinas marcadas, aulas DESMARCADAS dentro delas e quais estão abertas.
  const [picked, setPicked] = useState(() => new Set(selectAll ? (disciplines || []).map((d) => d.id) : []))
  const [skipped, setSkipped] = useState(() => new Set())
  const [openDisc, setOpenDisc] = useState(() => new Set())
  const toggleIn = (set, setter, key) => setter(() => { const n = new Set(set); n.has(key) ? n.delete(key) : n.add(key); return n })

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
  const pendentes = useMemo(() => {
    const busy = new Set(busyKey ? busyKey.split(',') : [])
    return pendingAulas(disciplines, lessonsByDisc, { velocidade, doZero })
      .filter((a) => !busy.has(`a:${a.lesson.item_id}`) && !busy.has(`d:${a.discipline.id}`))
  }, [lessonsByDisc, ids, velocidade, doZero, busyKey])
  // Só as disciplinas com alguma aula a registrar, na ordem do curso.
  const grupos = useMemo(() => {
    const m = new Map()
    const ratio = {}
    for (const [id, ls] of Object.entries(lessonsByDisc || {})) ratio[id] = lessonStats(ls).ratio
    for (const a of pendentes) {
      if ((ratio[a.discipline.id] ?? 0) >= PENDING_BELOW) continue
      if (!m.has(a.discipline.id)) m.set(a.discipline.id, { discipline: a.discipline, aulas: [], est: 0, ratio: ratio[a.discipline.id] ?? 0 })
      const g = m.get(a.discipline.id); g.aulas.push(a); g.est += a.est
    }
    return [...m.values()]
  }, [pendentes])
  const aulas = useMemo(
    () => grupos.flatMap((g) => g.aulas).filter((a) => picked.has(a.discipline.id) && !skipped.has(a.lesson.item_id)),
    [grupos, picked, skipped]
  )
  const pickedDiscs = grupos.filter((g) => picked.has(g.discipline.id)).map((g) => g.discipline)
  const win = PLAN_WINDOWS.find((w) => w.key === windowKey) || PLAN_WINDOWS[0]
  const { slots, unplaced } = useMemo(
    () => planAssistirSlots(aulas, { startDay, window: win, perDay, everyDays, skipWeekends, seed }),
    [aulas, startDay, windowKey, perDay, everyDays, skipWeekends, seed]
  )
  const totalEst = slots.reduce((s, a) => s + a.est, 0)
  const days = new Set(slots.map((s) => dayKeySP(new Date(s.at)))).size

  const perfis = [...new Set(pickedDiscs.map((d) => profileLabel(profileOf(d))))].join(' + ')
  const label = pickedDiscs.length === 1
    ? `${perfis} · ${disciplineName(pickedDiscs[0])}`
    : `${perfis} · ${pickedDiscs.length} disciplinas`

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

  if (!grupos.length) {
    return (
      <p className="pp-note">
        {Object.keys(lessonsByDisc || {}).length
          ? 'Nada pendente: as disciplinas já passaram de 90% registrado ou já têm tarefa na fila.'
          : 'Sem aulas lidas ainda — rode "Atualizar progresso" antes, para o plano saber o que falta.'}
      </p>
    )
  }

  const visible = showAll ? slots : slots.slice(0, PREVIEW_ROWS)

  return (
    <div className="plan">
      <div className="ag-field">
        <div className="plan-pick-head">
          <MetaLabel micro>Disciplinas com tempo a registrar · {grupos.length}</MetaLabel>
          {grupos.length > 1 && (
            <span>
              <button type="button" className="pp-link" onClick={() => setPicked(new Set(grupos.map((g) => g.discipline.id)))}>Marcar todas</button>
              {' · '}
              <button type="button" className="pp-link" onClick={() => setPicked(new Set())}>Limpar</button>
            </span>
          )}
        </div>
        <ul className="plan-pick">
          {grupos.map((g) => {
            const id = g.discipline.id
            const on = picked.has(id)
            const fora = g.aulas.filter((a) => skipped.has(a.lesson.item_id)).length
            const aberto = openDisc.has(id)
            return (
              <li key={id} data-on={on || undefined}>
                <div className="plan-pick-row">
                  <label className="plan-pick-main">
                    <input type="checkbox" checked={on} onChange={() => toggleIn(picked, setPicked, id)} />
                    <span className="plan-pick-name">
                      {disciplines.some((d) => profileOf(d) !== profileOf(g.discipline)) && <span className="plan-disc">{profileLabel(profileOf(g.discipline))} </span>}
                      {disciplineName(g.discipline)}
                    </span>
                  </label>
                  <span className="plan-est">{Math.round(g.ratio * 100)}% feito · {g.aulas.length - fora}/{g.aulas.length} aula{g.aulas.length === 1 ? '' : 's'} · ~{hoursLabel(g.est)}</span>
                  <button type="button" className="pp-link" onClick={() => toggleIn(openDisc, setOpenDisc, id)} aria-expanded={aberto}>{aberto ? 'fechar' : 'aulas'}</button>
                </div>
                {aberto && (
                  <ul className="plan-pick-aulas">
                    {g.aulas.map((a) => (
                      <li key={a.lesson.item_id}>
                        <label>
                          <input type="checkbox" disabled={!on} checked={on && !skipped.has(a.lesson.item_id)}
                            onChange={() => toggleIn(skipped, setSkipped, a.lesson.item_id)} />
                          <span>{a.lesson.title}</span>
                        </label>
                        <span className="plan-est">{hoursLabel(a.est)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            )
          })}
        </ul>
      </div>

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
      {!aulas.length ? (
        <p className="pp-note">Marque ao menos uma disciplina para ver os horários.</p>
      ) : (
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
                {pickedDiscs.length > 1 && <span className="plan-disc">{String(s.discipline.number ?? '').padStart(2, '0')} · </span>}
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
      )}

      <div className="plan-actions">
        <button type="button" className="chip" onClick={() => setSeed((s) => s + 1)}>Sortear outros horários</button>
        <PressableScale className="btn btn-primary" disabled={!slots.length || busy} onClick={submit}>
          {busy ? 'Agendando…' : `Agendar ${slots.length} aula${slots.length === 1 ? '' : 's'}`}
        </PressableScale>
      </div>
    </div>
  )
}
