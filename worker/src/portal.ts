/**
 * Ponte de LEITURA com o portal das faculdades (FIA / PUCRS, plataforma UOL
 * EdTech).
 *
 * O Worker nunca fala com o portal: quem fala é o agente local
 * (`python fia_cli.py agente`, no projeto `pos`), que guarda o cookie da sessão
 * só no próprio `.env`. Aqui ficam a fila de tarefas de LEITURA (app → agentes),
 * o registro das máquinas e a ingestão do progresso que os agentes leem.
 *
 * Tipos de tarefa: `sync` (LER disciplinas, aulas e tempo registrado e espelhar
 * aqui), `files` (baixar materiais/legendas para o R2) e `assistir` (registrar
 * tempo reproduzindo os vídeos em ritmo real — o único que escreve no portal).
 *
 * AGENDAMENTO: `run_after` segura a tarefa até o horário; a ordem da fila é
 * COALESCE(run_after, created_at), então a agendada entra no FIM da fila na
 * hora marcada. Quem decide a hora é o servidor, no `claim` — o agente não
 * precisa saber que existe agenda.
 *
 * VÁRIAS MÁQUINAS: cada agente se apresenta com um id próprio.
 *  1. `claimJob` é UM `UPDATE … WHERE id = (SELECT …) RETURNING *`. O D1
 *     serializa escritas, então duas máquinas pedindo ao mesmo tempo nunca
 *     pegam o mesmo job.
 *  2. No máximo uma leitura rodando por perfil em todas as máquinas juntas —
 *     duas leituras da mesma conta ao mesmo tempo só dobram as requisições ao
 *     portal para chegar no mesmo resultado.
 *
 * Se uma máquina some no meio de um job, o heartbeat para; depois de `STALE_MS`
 * o job volta para a fila e qualquer outra máquina retoma do zero (uma leitura
 * não tem estado a preservar).
 *
 * NADA aqui cria curso: o progresso só entra em disciplinas de um curso
 * EXISTENTE mapeado ao perfil (Configurações → Portal).
 */
import { userError } from './places'
import { assertCourse, getPortalConfig, isProfile, type DisciplinesEnv, type Profile } from './disciplines'

const nowISO = () => new Date().toISOString()

/** Heartbeat mais velho que isto = job abandonado (volta para a fila). */
export const STALE_MS = 3 * 60 * 1000
/** Agente sem contato há mais que isto aparece como offline. */
export const ONLINE_MS = 75 * 1000
/**
 * Agente de RESERVA (`reserve: true`, `ATLAS_RESERVA=1` no `.env` do agente) só
 * pega tarefa que já esperou isto na fila. O principal (a VM) consulta a cada
 * ~8 s, então com ele no ar a reserva nunca chega a ver a tarefa; se ele cair,
 * ou estiver preso num "registrar tempo" de horas (um agente roda uma tarefa
 * por vez), a reserva assume sozinha — sem ninguém mudar nada na fila.
 */
export const RESERVE_GRACE_MS = 90 * 1000

const KINDS = new Set(['sync', 'files', 'assistir', 'agenda'])
const ACTIVE = "('fila','rodando')"

const iso = (msAgo: number) => new Date(Date.now() - msAgo).toISOString()

function parseJson(raw: any, fallback: any) {
  if (raw && typeof raw === 'object') return raw
  try { return JSON.parse(raw || '') } catch { return fallback }
}

function hydrateJob(j: any) {
  if (!j) return j
  return { ...j, options: parseJson(j.options, {}), progress: parseJson(j.progress, {}) }
}

// ---------------------------------------------------------------- agentes

/**
 * Lista de agentes autorizados (`PORTAL_AGENTS` no wrangler.toml). A pasta do
 * agente fica no OneDrive: todo PC que a sincroniza e roda `fia_cli.py agente`
 * aparece com o MESMO id e pega tarefas com o código e o cookie que tiver —
 * foi assim que um PC esquecido fez tarefas da PUCRS falharem. Fora da lista,
 * a máquina é recusada já no "hello" e nem aparece na tela.
 */
function agentAllowed(env: DisciplinesEnv, id: string) {
  const list = String(env.PORTAL_AGENTS || '').split(',').map((s) => s.trim()).filter(Boolean)
  return !list.length || list.includes(id)
}

export async function agentHello(env: DisciplinesEnv, a: any) {
  const id = String(a?.agent_id || '').trim()
  if (!/^[\w-]{6,64}$/.test(id)) throw userError('agent_id inválido.', 422)
  if (!agentAllowed(env, id)) {
    throw userError('Esta máquina não está autorizada a atender a fila do portal (PORTAL_AGENTS no Worker). Desligue o agente aqui.', 403)
  }
  const profiles = (Array.isArray(a?.profiles) ? a.profiles : []).filter(isProfile)
  const name = String(a?.name || id).slice(0, 80)
  const reserve = !!a?.reserve
  // A reserva viaja na coluna `version` ("1.1+reserva") para a tela Agente
  // mostrar o papel de cada máquina sem migração nova.
  const version = a?.version ? String(a.version).slice(0, 40) + (reserve ? '+reserva' : '') : (reserve ? '+reserva' : null)
  const now = nowISO()
  await env.DB.prepare(
    `INSERT INTO portal_agents (id,name,profiles,version,current_job_id,last_seen_at,created_at)
     VALUES (?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET name=excluded.name, profiles=excluded.profiles,
       version=excluded.version, current_job_id=excluded.current_job_id, last_seen_at=excluded.last_seen_at`
  ).bind(id, name, JSON.stringify(profiles), version, a?.current_job_id || null, now, now).run()
  return { id, name, profiles, reserve }
}

export async function listAgents(env: DisciplinesEnv) {
  const { results } = await env.DB.prepare('SELECT * FROM portal_agents ORDER BY last_seen_at DESC').all<any>()
  const limit = iso(ONLINE_MS)
  return (results || []).map((a) => ({
    ...a,
    profiles: parseJson(a.profiles, []),
    online: (a.last_seen_at || '') >= limit
  }))
}

export async function forgetAgent(env: DisciplinesEnv, id: string) {
  await env.DB.prepare('DELETE FROM portal_agents WHERE id = ?').bind(id).run()
  return { ok: true }
}

// ---------------------------------------------------------------- jobs (lado do app)

export async function createJob(env: DisciplinesEnv, j: any) {
  const id = String(j?.id || crypto.randomUUID())
  const kind = String(j?.kind || '')
  if (!KINDS.has(kind)) throw userError('Tipo de tarefa desconhecido.', 422)

  let profile: Profile | null = isProfile(j?.profile) ? j.profile : null
  const disciplineId: string | null = j?.discipline_id || null
  // Opções vindas do app (velocidade/do-zero para o assistir, quais arquivos
  // para o files). O número da disciplina viaja aqui para o agente — que lê o
  // portal por número, não pelo id do Atlas.
  const options: any = { ...parseJson(j?.options, {}) }
  if (disciplineId) {
    const d: any = await env.DB.prepare('SELECT id, portal_key, number FROM disciplines WHERE id = ?').bind(disciplineId).first()
    if (!d) throw userError('Disciplina não encontrada no servidor.', 422)
    const p = String(d.portal_key || '').split(':')[0]
    if (isProfile(p)) profile = p
    const num = d.number ?? Number(String(d.portal_key || '').split(':')[1])
    if (Number.isFinite(Number(num))) options.discipline_number = Number(num)
  }
  if (!profile) throw userError('Informe o perfil (fia ou pucrs).', 422)
  // O assistir escreve tempo no portal e roda por horas: exige uma disciplina
  // escolhida (assistir "o curso todo" de um botão seria uma sessão sem fim).
  if (kind === 'assistir' && !disciplineId) {
    throw userError('Para registrar tempo, escolha uma disciplina específica.', 422)
  }

  const target = j?.target_agent_id ? String(j.target_agent_id) : null
  const runAfter = parseRunAfter(j?.run_after)
  const now = nowISO()

  // Deduplicação POR ESCOPO: uma tarefa do curso inteiro (sem disciplina) e uma
  // de uma disciplina são coisas diferentes e podem coexistir na fila. Só é
  // duplicata a tarefa de MESMO tipo, MESMO perfil e MESMO alvo (mesma
  // disciplina, ou ambas o curso todo) — e no MESMO momento: "atualizar agora"
  // não é duplicata de "atualizar amanhã às 7h". Entre as agendadas, colide só
  // o que cairia a menos de `SAME_SLOT_MS` uma da outra.
  // A aula (`options.aula`, um item do portal) também é alvo: duas aulas da
  // mesma disciplina no mesmo horário não são duplicata uma da outra.
  const aula = options.aula != null && options.aula !== '' ? String(options.aula) : ''
  if (aula) options.aula = aula
  const same = `status IN ${ACTIVE} AND kind = ? AND profile = ? AND IFNULL(discipline_id,'') = IFNULL(?,'')
    AND IFNULL(json_extract(options,'$.aula'),'') = ?`
  const dup: any = runAfter
    ? await env.DB.prepare(
        `SELECT id FROM portal_jobs WHERE ${same} AND status='fila' AND run_after BETWEEN ? AND ?`
      ).bind(kind, profile, disciplineId, aula, isoAt(runAfter, -SAME_SLOT_MS), isoAt(runAfter, SAME_SLOT_MS)).first()
    : await env.DB.prepare(
        `SELECT id FROM portal_jobs WHERE ${same} AND (run_after IS NULL OR run_after <= ?)`
      ).bind(kind, profile, disciplineId, aula, now).first()
  if (dup) {
    throw userError(runAfter
      ? 'Já existe uma tarefa igual agendada para perto desse horário.'
      : 'Já existe uma tarefa igual (mesmo tipo e alvo) na fila ou em andamento.', 409)
  }

  await env.DB.prepare(
    `INSERT INTO portal_jobs (id,profile,kind,discipline_id,options,target_agent_id,status,run_after,created_at,updated_at)
     VALUES (?,?,?,?,?,?,'fila',?,?,?)`
  ).bind(id, profile, kind, disciplineId, JSON.stringify(options), target, runAfter, now, now).run()
  return hydrateJob(await env.DB.prepare('SELECT * FROM portal_jobs WHERE id = ?').bind(id).first())
}

/**
 * PLANO ESPAÇADO do "registrar tempo": várias tarefas `assistir`, uma por aula,
 * cada uma com seu horário — o app calcula os horários (prévia na tela, com
 * sorteio) e manda tudo de uma vez. Registrar a disciplina inteira de uma
 * sentada é o padrão que ninguém que assiste de verdade produz; espalhar as
 * aulas por dias e horários diferentes é o que o ritmo de um aluno parece.
 *
 * Todas levam o mesmo `options.plan_id`, que é o que a tela Agente agrupa e o
 * que `cancelPlan` tira da fila de uma vez. Aula que já tem tarefa ativa (na
 * fila, agendada ou rodando) é PULADA, não erro: refazer um plano por cima de
 * outro não pode duplicar registro.
 */
export async function createPlan(env: DisciplinesEnv, p: any) {
  const items = Array.isArray(p?.items) ? p.items : []
  if (!items.length) throw userError('O plano está vazio: nenhuma aula com tempo a registrar.', 422)
  if (items.length > MAX_PLAN_ITEMS) throw userError(`No máximo ${MAX_PLAN_ITEMS} aulas por plano.`, 422)
  const planId = String(p?.plan_id || crypto.randomUUID())
  const base = { ...parseJson(p?.options, {}) }
  const label = p?.label ? String(p.label).slice(0, 120) : null

  // Valida tudo ANTES de gravar: um horário inválido no meio não pode deixar
  // meio plano na fila.
  const discs = new Map<string, any>()
  for (const it of items) {
    const id = String(it?.discipline_id || '')
    if (!id) throw userError('Cada aula do plano precisa da disciplina.', 422)
    if (!it?.aula) throw userError('Cada item do plano precisa da aula (item do portal).', 422)
    if (!it?.run_after) throw userError('Cada aula do plano precisa de um horário.', 422)
    // Fora de um plano, horário passado = "agora". Num plano, seria uma aula
    // furando a agenda no instante em que se confirma — melhor recusar.
    if (!parseRunAfter(it.run_after)) throw userError('Há aula do plano com horário já passado. Sorteie de novo.', 422)
    if (!discs.has(id)) {
      const d: any = await env.DB.prepare('SELECT id, portal_key, number FROM disciplines WHERE id = ?').bind(id).first()
      if (!d) throw userError('Disciplina não encontrada no servidor.', 422)
      const prof = String(d.portal_key || '').split(':')[0]
      if (!isProfile(prof)) throw userError('Disciplina sem vínculo com o portal (FIA ou PUCRS).', 422)
      discs.set(id, { profile: prof, number: d.number ?? Number(String(d.portal_key).split(':')[1]) })
    }
  }

  const { results: activeRows } = await env.DB.prepare(
    `SELECT json_extract(options,'$.aula') AS aula FROM portal_jobs
      WHERE status IN ${ACTIVE} AND kind='assistir' AND json_extract(options,'$.aula') IS NOT NULL`
  ).all<any>()
  const busy = new Set((activeRows || []).map((r) => String(r.aula)))

  const now = nowISO()
  const stmts: D1PreparedStatement[] = []
  const created: string[] = []
  let skipped = 0
  for (const it of items) {
    const aula = String(it.aula)
    if (busy.has(aula)) { skipped++; continue }
    busy.add(aula)
    const d = discs.get(String(it.discipline_id))
    const options = {
      ...base,
      aula,
      aula_titulo: it.aula_titulo ? String(it.aula_titulo).slice(0, 200) : undefined,
      plan_id: planId,
      plan_label: label || undefined,
      discipline_number: Number.isFinite(Number(d.number)) ? Number(d.number) : undefined
    }
    const id = crypto.randomUUID()
    created.push(id)
    stmts.push(env.DB.prepare(
      `INSERT INTO portal_jobs (id,profile,kind,discipline_id,options,target_agent_id,status,run_after,created_at,updated_at)
       VALUES (?,?,'assistir',?,?,?,'fila',?,?,?)`
    ).bind(id, d.profile, String(it.discipline_id), JSON.stringify(options), p?.target_agent_id ? String(p.target_agent_id) : null,
      parseRunAfter(it.run_after), now, now))
  }
  for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50))
  return { plan_id: planId, created: created.length, skipped }
}

/** Tira da fila tudo o que ainda não começou de um plano. O que roda, continua. */
export async function cancelPlan(env: DisciplinesEnv, planId: string) {
  const now = nowISO()
  const res = await env.DB.prepare(
    `UPDATE portal_jobs SET status='cancelada', finished_at=?, updated_at=?
      WHERE status='fila' AND json_extract(options,'$.plan_id') = ?`
  ).bind(now, now, planId).run()
  return { cancelled: res.meta?.changes || 0 }
}

/** Um plano é por semanas, não por ano: acima disto é engano. */
const MAX_PLAN_ITEMS = 120

/** Duas agendadas iguais a menos disto uma da outra são a mesma tarefa. */
const SAME_SLOT_MS = 30 * 60 * 1000
/** Agendar mais longe que isto é engano de data (o ano errado no seletor). */
const MAX_AHEAD_MS = 90 * 24 * 60 * 60 * 1000

const isoAt = (iso: string, deltaMs: number) => new Date(new Date(iso).getTime() + deltaMs).toISOString()

/**
 * Horário de agendamento vindo do app → ISO UTC normalizado, ou NULL ("assim
 * que houver vez"). Normalizar importa: a fila compara `run_after` como TEXTO,
 * e "2026-10-20T22:00-03:00" ficaria fora de ordem com os "…Z" do resto.
 * Horário já passado (ou a menos de um minuto) é o mesmo que "agora".
 */
function parseRunAfter(raw: any): string | null {
  if (raw == null || raw === '') return null
  const t = new Date(String(raw)).getTime()
  if (!Number.isFinite(t)) throw userError('Horário de agendamento inválido.', 422)
  const now = Date.now()
  if (t <= now + 60 * 1000) return null
  if (t > now + MAX_AHEAD_MS) throw userError('Agende para no máximo 90 dias à frente.', 422)
  return new Date(t).toISOString()
}

/**
 * Muda o horário de uma tarefa que ainda está na fila.
 *  - `run_after` no futuro → reagenda;
 *  - `run_after` vazio → "rodar agora": vai para o FIM da fila de agora (o
 *    instante vira o lugar dela na ordem), e não para a frente de quem já
 *    estava esperando.
 */
export async function rescheduleJob(env: DisciplinesEnv, id: string, p: any) {
  const now = nowISO()
  const runAfter = parseRunAfter(p?.run_after) || now
  const res = await env.DB.prepare(
    `UPDATE portal_jobs SET run_after=?, updated_at=? WHERE id=? AND status='fila'`
  ).bind(runAfter, now, id).run()
  if (!res.meta?.changes) throw userError('Essa tarefa já começou ou já terminou.', 409)
  return hydrateJob(await env.DB.prepare('SELECT * FROM portal_jobs WHERE id = ?').bind(id).first())
}

/**
 * A fila inteira, para a tela "Agente": tudo o que está rodando/esperando (na
 * ordem em que os agentes vão pegar), as últimas encerradas e as máquinas.
 * Diferente de `listJobs`, não recorta por escopo — é a visão da casa.
 */
export async function queueOverview(env: DisciplinesEnv) {
  const cols = `j.*, d.title AS discipline_title, d.number AS discipline_number`
  const from = `FROM portal_jobs j LEFT JOIN disciplines d ON d.id = j.discipline_id`
  const [active, recent, agents, config] = await Promise.all([
    env.DB.prepare(
      `SELECT ${cols} ${from} WHERE j.status IN ${ACTIVE}
        ORDER BY CASE WHEN j.status='rodando' THEN 0 ELSE 1 END, COALESCE(j.run_after, j.created_at) LIMIT 200`
    ).all<any>(),
    env.DB.prepare(
      `SELECT ${cols} ${from} WHERE j.status NOT IN ${ACTIVE}
        ORDER BY COALESCE(j.finished_at, j.updated_at) DESC LIMIT 25`
    ).all<any>(),
    listAgents(env),
    getPortalConfig(env)
  ])
  return {
    active: (active.results || []).map(hydrateJob),
    recent: (recent.results || []).map(hydrateJob),
    agents, config, now: nowISO()
  }
}

export async function listJobs(env: DisciplinesEnv, { disciplineId }: { disciplineId?: string | null } = {}) {
  let jobsQ
  if (disciplineId) {
    const d: any = await env.DB.prepare('SELECT portal_key FROM disciplines WHERE id = ?').bind(disciplineId).first()
    const profile = String(d?.portal_key || '').split(':')[0]
    jobsQ = env.DB.prepare(
      `SELECT * FROM portal_jobs WHERE discipline_id = ? OR (discipline_id IS NULL AND profile = ?)
       ORDER BY CASE WHEN status IN ${ACTIVE} THEN 0 ELSE 1 END, created_at DESC LIMIT 15`
    ).bind(disciplineId, isProfile(profile) ? profile : '')
  } else {
    jobsQ = env.DB.prepare(
      `SELECT * FROM portal_jobs ORDER BY CASE WHEN status IN ${ACTIVE} THEN 0 ELSE 1 END, created_at DESC LIMIT 30`
    )
  }
  const [{ results }, agents, config] = await Promise.all([jobsQ.all<any>(), listAgents(env), getPortalConfig(env)])
  return { jobs: (results || []).map(hydrateJob), agents, config, now: nowISO() }
}

export async function cancelJob(env: DisciplinesEnv, id: string) {
  const now = nowISO()
  await env.DB.batch([
    env.DB.prepare(`UPDATE portal_jobs SET status='cancelada', finished_at=?, updated_at=? WHERE id=? AND status='fila'`).bind(now, now, id),
    env.DB.prepare(`UPDATE portal_jobs SET cancel_requested=1, updated_at=? WHERE id=? AND status='rodando'`).bind(now, id)
  ])
  return hydrateJob(await env.DB.prepare('SELECT * FROM portal_jobs WHERE id = ?').bind(id).first())
}

export async function clearFinishedJobs(env: DisciplinesEnv) {
  await env.DB.prepare(`DELETE FROM portal_jobs WHERE status NOT IN ${ACTIVE}`).run()
  return { ok: true }
}

// ---------------------------------------------------------------- jobs (lado do agente)

async function requeueStale(env: DisciplinesEnv) {
  const now = nowISO()
  await env.DB.prepare(
    `UPDATE portal_jobs SET status='fila', agent_id=NULL, heartbeat_at=NULL, updated_at=?,
       error='A máquina que rodava esta leitura parou de responder; ela voltou para a fila.'
     WHERE status='rodando' AND (heartbeat_at IS NULL OR heartbeat_at < ?)`
  ).bind(now, iso(STALE_MS)).run()
  await env.DB.prepare(
    `UPDATE portal_jobs SET status='cancelada', finished_at=?, updated_at=? WHERE status='fila' AND cancel_requested=1`
  ).bind(now, now).run()
}

export async function claimJob(env: DisciplinesEnv, a: any) {
  const agent = await agentHello(env, a)
  await requeueStale(env)
  if (!agent.profiles.length) return { job: null }

  const now = nowISO()
  // Reserva: só o que já esperou RESERVE_GRACE_MS desde que ficou elegível.
  const readyBy = agent.reserve ? iso(RESERVE_GRACE_MS) : now
  const marks = agent.profiles.map(() => '?').join(',')
  const job: any = await env.DB.prepare(
    `UPDATE portal_jobs
        SET status='rodando', agent_id=?, started_at=IFNULL(started_at, ?), heartbeat_at=?,
            attempts=attempts+1, updated_at=?
      WHERE id = (
        SELECT j.id FROM portal_jobs j
         WHERE j.status='fila'
           AND (j.run_after IS NULL OR j.run_after <= ?)
           AND COALESCE(j.run_after, j.created_at) <= ?
           AND j.profile IN (${marks})
           AND (j.target_agent_id IS NULL OR j.target_agent_id = ?)
           AND NOT EXISTS (
                 SELECT 1 FROM portal_jobs r
                  WHERE r.status='rodando' AND r.profile=j.profile)
         ORDER BY COALESCE(j.run_after, j.created_at)
         LIMIT 1)
        AND status='fila'
      RETURNING *`
  ).bind(agent.id, now, now, now, now, readyBy, ...agent.profiles, agent.id).first()

  if (!job) return { job: null }
  await env.DB.prepare('UPDATE portal_agents SET current_job_id=? WHERE id=?').bind(job.id, agent.id).run()
  return { job: hydrateJob(job) }
}

/** Heartbeat + progresso do job. A resposta diz ao agente se deve parar. */
export async function jobProgress(env: DisciplinesEnv, id: string, p: any) {
  const agentId = String(p?.agent_id || '')
  const now = nowISO()
  const res = await env.DB.prepare(
    `UPDATE portal_jobs SET heartbeat_at=?, progress=?, log_tail=?, updated_at=?
      WHERE id=? AND status='rodando' AND agent_id=?`
  ).bind(now, JSON.stringify(p?.progress || {}), String(p?.log_tail || '').slice(-4000), now, id, agentId).run()
  await env.DB.prepare('UPDATE portal_agents SET last_seen_at=? WHERE id=?').bind(now, agentId).run()

  if (!res.meta?.changes) return { lost: true, cancel: true }
  const row: any = await env.DB.prepare('SELECT cancel_requested FROM portal_jobs WHERE id=?').bind(id).first()
  return { lost: false, cancel: !!row?.cancel_requested }
}

export async function finishJob(env: DisciplinesEnv, id: string, p: any) {
  const agentId = String(p?.agent_id || '')
  const status = ['concluida', 'falhou', 'cancelada'].includes(p?.status) ? p.status : 'falhou'
  const now = nowISO()
  await env.DB.prepare(
    `UPDATE portal_jobs SET status=?, error=?, progress=?, log_tail=?, finished_at=?, heartbeat_at=?, updated_at=?
      WHERE id=? AND agent_id=? AND status='rodando'`
  ).bind(
    status, p?.error ? String(p.error).slice(0, 1000) : null,
    JSON.stringify(p?.progress || {}), String(p?.log_tail || '').slice(-4000),
    now, now, now, id, agentId
  ).run()
  await env.DB.prepare('UPDATE portal_agents SET current_job_id=NULL, last_seen_at=? WHERE id=?').bind(now, agentId).run()
  return { ok: true }
}

// ---------------------------------------------------------------- progresso lido do portal

/**
 * Recebe o mapa do portal que o agente leu (disciplinas → itens → partes) e
 * espelha em `discipline_lessons`.
 *
 * Disciplina é casada por `portal_key` ('<perfil>:<número>'). Se ainda não
 * existe, é criada DENTRO do curso mapeado ao perfil — e só se esse curso
 * existir. Sem mapeamento, nada é criado e o agente recebe um erro claro.
 */
export async function ingestProgress(env: DisciplinesEnv, payload: any) {
  const profile = payload?.profile
  if (!isProfile(profile)) throw userError('Perfil inválido.', 422)
  const cfg = await getPortalConfig(env)
  const courseId = cfg[profile]
  if (!courseId) {
    throw userError(`O perfil "${profile}" não está ligado a nenhum curso. No app: Configurações → Portal → escolha o curso existente.`, 422)
  }
  await assertCourse(env, courseId)

  const now = nowISO()
  const summary: Record<string, number> = { disciplines_created: 0, disciplines_matched: 0, disciplines_renamed: 0, lessons: 0 }
  const stmts: D1PreparedStatement[] = []

  for (const d of Array.isArray(payload?.disciplines) ? payload.disciplines : []) {
    const number = Number(d?.number)
    if (!Number.isFinite(number)) continue
    const key = `${profile}:${number}`
    const title = String(d.title || `Disciplina ${number}`).replace(/\s+/g, ' ').trim().slice(0, 300)
    let disc: any = await env.DB.prepare('SELECT id, title FROM disciplines WHERE portal_key = ?').bind(key).first()
    if (!disc) {
      const newId = crypto.randomUUID()
      await env.DB.prepare(
        `INSERT INTO disciplines (id,course_id,number,title,status,portal_key,created_at,updated_at)
         VALUES (?,?,?,?,'pendente',?,?,?)`
      ).bind(newId, courseId, number, title, key, now, now).run()
      disc = { id: newId }
      summary.disciplines_created++
    } else {
      summary.disciplines_matched++
      // O portal RENUMERA e renomeia disciplinas (a PUCRS 12 de setembro virou a
      // 19; a 12 de hoje é outra). O número casa a linha; o nome segue o portal,
      // senão o app mostra o nome antigo sobre as aulas novas.
      if (d.title && disc.title !== title) {
        await env.DB.prepare('UPDATE disciplines SET title=?, updated_at=? WHERE id=?').bind(title, now, disc.id).run()
        summary.disciplines_renamed = (summary.disciplines_renamed || 0) + 1
      }
    }

    const items = Array.isArray(d?.items) ? d.items : []
    items.forEach((it: any, position: number) => {
      const itemId = String(it?.item_id || '')
      if (!itemId) return
      const parts = (Array.isArray(it.parts) ? it.parts : []).map((pt: any) => ({
        parte_id: String(pt.parte_id || ''),
        titulo: String(pt.titulo || ''),
        docente: String(pt.docente || ''),
        duracao_s: pt.duracao_s == null ? null : Math.round(Number(pt.duracao_s)),
        posicao_s: Math.round(Number(pt.posicao_s) || 0)
      }))
      const duration = parts.reduce((acc: number, pt: any) => acc + (pt.duracao_s || 0), 0)
      const registered = parts.reduce(
        (acc: number, pt: any) => acc + Math.min(pt.posicao_s || 0, pt.duracao_s ?? pt.posicao_s ?? 0), 0
      )
      stmts.push(env.DB.prepare(
        `INSERT INTO discipline_lessons (id,discipline_id,item_id,position,title,kind,duration_s,registered_s,parts,synced_at,updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET discipline_id=excluded.discipline_id, position=excluded.position,
           title=excluded.title, kind=excluded.kind, duration_s=excluded.duration_s,
           registered_s=excluded.registered_s, parts=excluded.parts, synced_at=excluded.synced_at,
           updated_at=excluded.updated_at`
      ).bind(
        `${profile}:${itemId}`, disc.id, itemId, position, String(it.title || '').slice(0, 300),
        String(it.kind || 'Aula').slice(0, 40), parts.length ? duration : null,
        parts.length ? Math.round(registered) : null, JSON.stringify(parts), now, now
      ))
      summary.lessons++
    })
  }

  for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50))
  return summary
}

// ---------------------------------------------------------------- datas de avaliações (Agenda)

const normTitle = (s: string) =>
  String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ').trim()

/** Recuperação com prazo além disto é "porta aberta" (o portal põe 2028–2031), não compromisso. */
const RECUPERACAO_HORIZON_DAYS = 365

/** 'DD/MM/AAAA' ou 'AAAA-MM-DD' → 'AAAA-MM-DD' (ou null). */
function dayKey(raw: any): string | null {
  const s = String(raw || '').trim()
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (m) return `${m[1]}-${m[2]}-${m[3]}`
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null
}

/** Hoje em São Paulo (UTC-3 fixo, como em time.js). */
const spToday = (deltaDays = 0) => new Date(Date.now() - 3 * 3600_000 + deltaDays * 86400_000).toISOString().slice(0, 10)

/**
 * Prazos de avaliação lidos do portal (modal "Ver avaliações" do cronograma)
 * → tarefas da Agenda. Quem lê o portal é o agente; quem decide o que vira
 * tarefa é o Worker, para mudar a regra sem reinstalar o agente na VM.
 *
 * - id determinístico `portal-<perfil>-<disciplina>-<tipo>`: reimportar ATUALIZA
 *   (prazo mudou no portal) em vez de duplicar;
 * - o UPDATE só mexe em título, prazo, tipo e vínculo — NUNCA em `status`: o que
 *   a pessoa marcou como feito continua feito — e só quando algo mudou, para não
 *   empurrar `updated_at` à toa e atropelar edição local pendente no outbox;
 * - prazo já passado é ignorado (o histórico não é agenda); recuperação com
 *   prazo além de um ano também (o portal usa 2028–2031 como "sem prazo");
 * - a disciplina é casada pelo nome normalizado dentro do curso do perfil.
 */
export async function ingestAgenda(env: DisciplinesEnv, payload: any) {
  const profile = payload?.profile
  if (!isProfile(profile)) throw userError('Perfil inválido.', 422)
  const cfg = await getPortalConfig(env)
  const courseId = cfg[profile]
  if (!courseId) throw userError(`O perfil "${profile}" não está ligado a nenhum curso (Configurações → Portal).`, 422)
  await assertCourse(env, courseId)

  const { results: discs } = await env.DB.prepare('SELECT id, title FROM disciplines WHERE course_id = ?').bind(courseId).all<any>()
  const byName = new Map((discs || []).map((d: any) => [normTitle(d.title), d.id]))
  const today = spToday()
  const horizon = spToday(RECUPERACAO_HORIZON_DAYS)
  const now = nowISO()
  const out = { criadas: 0, atualizadas: 0, iguais: 0, passadas: 0, distantes: 0, sem_disciplina: 0 }

  for (const a of Array.isArray(payload?.avaliacoes) ? payload.avaliacoes : []) {
    const disciplina = String(a?.disciplina || '').replace(/\s+/g, ' ').trim()
    const tipo = String(a?.tipo || 'Avaliação').replace(/\s+/g, ' ').trim()
    const due = dayKey(a?.prazo)
    if (!disciplina || !due) continue
    const recuperacao = /recupera/i.test(tipo)
    if (due < today) { out.passadas++; continue }
    if (recuperacao && due > horizon) { out.distantes++; continue }

    const trabalho = /tpf|trabalho|dep[oó]sito|assignment|projeto/i.test(tipo + ' ' + disciplina)
    const kind = trabalho ? 'trabalho' : 'prova'
    const priority = recuperacao ? 'baixa' : trabalho ? 'media' : 'alta'
    const discId = byName.get(normTitle(disciplina)) || null
    if (!discId) out.sem_disciplina++
    const id = `portal-${profile}-${normTitle(disciplina).replace(/ /g, '-').slice(0, 60)}-${normTitle(tipo).replace(/ /g, '-').slice(0, 30)}`
    const title = `${tipo} — ${disciplina}`.slice(0, 200)
    const notes = `Prazo final no portal (${profile.toUpperCase()}). Atualizado automaticamente por "Datas" do agente.`

    const prev: any = await env.DB.prepare('SELECT title, due_date, kind, discipline_id FROM tasks WHERE id = ?').bind(id).first()
    if (!prev) {
      await env.DB.prepare(
        `INSERT INTO tasks (id,course_id,discipline_id,title,notes,kind,due_date,priority,status,completed_at,created_at,updated_at)
         VALUES (?,?,?,?,?,?,?,?,'pending',NULL,?,?)`
      ).bind(id, courseId, discId, title, notes, kind, due, priority, now, now).run()
      out.criadas++
    } else if (prev.title !== title || prev.due_date !== due || prev.kind !== kind || (discId && prev.discipline_id !== discId)) {
      await env.DB.prepare(
        `UPDATE tasks SET title=?, due_date=?, kind=?, discipline_id=COALESCE(?, discipline_id), updated_at=? WHERE id=?`
      ).bind(title, due, kind, discId, now, id).run()
      out.atualizadas++
    } else {
      out.iguais++
    }
  }
  return out
}
