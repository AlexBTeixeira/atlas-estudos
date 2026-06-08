/**
 * Atlas Estudos — Worker (API + proxy seguro). ESPEC §5.
 * Chaves Gemini/Notion = Worker Secrets; nunca trafegam ao cliente.
 * D1 é a fonte canônica; o cliente é local-first e sincroniza via outbox.
 */
import { enrichText, generateTags, generateTitle, summarizeWeek } from './ai'
import * as notion from './notion'

interface Env {
  DB: D1Database
  ASSETS: Fetcher
  GEMINI_API_KEY: string
  GEMINI_MODEL: string
  ANTHROPIC_API_KEY: string  // Worker Secret (Claude)
  ANTHROPIC_MODEL: string    // ex.: claude-haiku-4-5
  AI_PROVIDER?: string       // provedor padrão se o cliente não enviar ('gemini' | 'claude')
  NOTION_API_KEY: string
  NOTION_VERSION: string
  APP_ACCESS_TOKEN?: string // se definido, exige Bearer/cookie em todo /api (Worker Secret)
  APP_ORIGIN?: string       // origem permitida em CORS (produção); vazio = reflete (dev)
  AI_RATE_LIMIT?: string    // máx. de enriquecimentos por minuto por IP (default 20)
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
const err = (message: string, status = 500) => json({ error: message }, status)
const nowISO = () => new Date().toISOString()

const MAX_ENRICH_CHARS = 100_000

/**
 * Traduz erros do provedor de IA (Gemini/Claude) em resposta clara ao cliente,
 * em vez de "Erro interno" genérico. Retorna null se não reconhecer (cai no 500).
 */
function aiUserError(e: any): { message: string; status: number } | null {
  const m = String(e?.message || e)
  if (/não configurada/i.test(m)) {
    return { message: m, status: 400 } // chave do provedor escolhido ausente no Worker
  }
  if (/Gemini 429|RESOURCE_EXHAUSTED|credits are depleted|quota/i.test(m)) {
    return { message: 'A cota da API do Google (Gemini) se esgotou. Verifique o faturamento no Google AI Studio.', status: 429 }
  }
  if (/Claude (429|400|402|403)|rate_limit|billing|insufficient|credit balance/i.test(m)) {
    return { message: 'A cota/faturamento da API da Anthropic (Claude) está esgotada. Verifique os créditos no console da Anthropic.', status: 429 }
  }
  return null
}

/** Cabeçalhos CORS por requisição. Trava na APP_ORIGIN quando configurada. */
function corsHeaders(req: Request, env: Env): Record<string, string> {
  const origin = req.headers.get('Origin') || ''
  const allow = env.APP_ORIGIN && env.APP_ORIGIN.length
    ? env.APP_ORIGIN
    : (origin || '*') // sem APP_ORIGIN: reflete a origem (dev). Configure APP_ORIGIN em produção.
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Vary': 'Origin'
  }
}

/** Copia a resposta adicionando os cabeçalhos CORS (headers de ASSETS são imutáveis; só /api passa aqui). */
function withCors(res: Response, cors: Record<string, string>): Response {
  const r = new Response(res.body, res)
  for (const k in cors) r.headers.set(k, cors[k])
  return r
}

/** Portão de acesso. Se APP_ACCESS_TOKEN não estiver configurado, a API fica aberta (configure para travar). */
function authorized(req: Request, env: Env): boolean {
  const token = env.APP_ACCESS_TOKEN
  if (!token) return true
  const auth = req.headers.get('Authorization') || ''
  const m = auth.match(/^Bearer\s+(.+)$/i)
  if (m && safeEqual(m[1], token)) return true
  const cookie = req.headers.get('Cookie') || ''
  const cm = cookie.match(/(?:^|;\s*)atlas_token=([^;]+)/)
  if (cm && safeEqual(decodeURIComponent(cm[1]), token)) return true
  return false
}

/** Comparação em tempo constante (evita timing attack no token). */
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let out = 0
  for (let i = 0; i < a.length; i++) out |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return out === 0
}

/** Rate limit de janela fixa em D1. Retorna false quando excede o limite. */
async function withinRateLimit(env: Env, key: string, limit: number, windowMs = 60000): Promise<boolean> {
  const bucket = Math.floor(Date.now() / windowMs)
  const k = `${key}:${bucket}`
  await env.DB.prepare(
    'INSERT INTO rate_limits (key, window_start, count) VALUES (?,?,1) ON CONFLICT(key) DO UPDATE SET count = count + 1'
  ).bind(k, bucket).run()
  const row: any = await env.DB.prepare('SELECT count FROM rate_limits WHERE key=?').bind(k).first()
  // limpeza best-effort de janelas antigas (não bloqueia a resposta)
  env.DB.prepare('DELETE FROM rate_limits WHERE window_start < ?').bind(bucket - 2).run().catch(() => {})
  return (row?.count ?? 0) <= limit
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url)
    const cors = corsHeaders(req, env)
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors })

    // Não-API → serve o PWA estático (dist/). SPA fallback cuida das rotas do app.
    if (!url.pathname.startsWith('/api')) return env.ASSETS.fetch(req)

    // Portão de acesso: se APP_ACCESS_TOKEN estiver configurado, exige token válido.
    if (!authorized(req, env)) return withCors(err('Não autorizado.', 401), cors)

    const res = await routeApi(req, env, url).catch((e: any) => {
      console.error('API error:', e?.stack || e?.message || e)
      return err('Erro interno. Tente novamente.', 500)
    })
    return withCors(res, cors)
  }
}

async function routeApi(req: Request, env: Env, url: URL): Promise<Response> {
    const path = url.pathname.replace(/^\/api/, '')
    const body = req.method !== 'GET' ? await req.json().catch(() => ({})) : {}

    try {
      // ---------------- IA ----------------
      if (path === '/ai/enrich' && req.method === 'POST') {
        const text = (body as any).text || ''
        if (text.length > MAX_ENRICH_CHARS) return err('Texto muito longo para enriquecer.', 413)
        const limit = Number(env.AI_RATE_LIMIT) || 20
        const ip = req.headers.get('cf-connecting-ip') || 'local'
        if (!(await withinRateLimit(env, `enrich:${ip}`, limit))) {
          return err('Muitas solicitações de IA. Aguarde um minuto.', 429)
        }
        const provider = (body as any).provider
        try {
          const enriched_text = await enrichText(env, text, provider)
          const [tags, title] = await Promise.all([
            generateTags(env, text, provider), // curadoria: 3–5 tags (falha silenciosa)
            generateTitle(env, text, provider) // título descritivo (falha silenciosa → '')
          ])
          return json({ enriched_text, tags, title })
        } catch (e: any) {
          const ue = aiUserError(e)
          if (ue) return err(ue.message, ue.status)
          throw e // erros desconhecidos caem no catch global (500)
        }
      }

      if (path === '/ai/weekly-summary' && req.method === 'POST') {
        const notes = (body as any).notes || []
        const limit = Number(env.AI_RATE_LIMIT) || 20
        const ip = req.headers.get('cf-connecting-ip') || 'local'
        if (!(await withinRateLimit(env, `summary:${ip}`, limit))) {
          return err('Muitas solicitações de IA. Aguarde um minuto.', 429)
        }
        try {
          const summary = await summarizeWeek(env, notes, (body as any).provider)
          return json({ summary })
        } catch (e: any) {
          const ue = aiUserError(e)
          if (ue) return err(ue.message, ue.status)
          throw e
        }
      }

      // ---------------- Notion ----------------
      if (path === '/notion/search-pages') return json(await notion.searchPages(env))
      if (path === '/notion/list-databases') return json(await notion.listDatabases(env, (body as any).page_id))
      if (path === '/notion/list-pages') return json(await notion.listPages(env, (body as any).database_id))
      if (path === '/notion/append-to-page') {
        const r = await notion.appendToPage(env, (body as any).page_id, (body as any).enriched_text)
        return json({ success: true, ...r })
      }
      if (path === '/notion/create-page') {
        const r = await notion.createPage(env, (body as any).page_title || 'Sem título', (body as any).enriched_text, (body as any).parent_id)
        return json({ success: true, ...r })
      }
      if (path === '/notion/preview-json') {
        const payload = await notion.previewJson(env, (body as any).page_title || 'Sem título', (body as any).enriched_text, (body as any).parent_id)
        return json({ payload })
      }

      // ---------------- Notas ----------------
      if (path === '/notes' && req.method === 'GET') {
        const { results } = await env.DB.prepare('SELECT * FROM notes ORDER BY updated_at DESC').all()
        return json(results)
      }
      if (path === '/notes' && req.method === 'POST') return json(await upsertNote(env, body as any))
      const noteMatch = path.match(/^\/notes\/(.+)$/)
      if (noteMatch) {
        const id = noteMatch[1]
        if (req.method === 'GET') return json(await env.DB.prepare('SELECT * FROM notes WHERE id=?').bind(id).first())
        if (req.method === 'DELETE') { await env.DB.prepare('DELETE FROM notes WHERE id=?').bind(id).run(); return new Response(null, { status: 204 }) }
      }

      // ---------------- Cursos ----------------
      if (path === '/courses' && req.method === 'GET') {
        const { results } = await env.DB.prepare('SELECT * FROM courses WHERE archived=0 ORDER BY created_at').all()
        return json(results)
      }
      if (path === '/courses' && req.method === 'POST') return json(await upsertCourse(env, body as any))
      const courseMatch = path.match(/^\/courses\/(.+)$/)
      if (courseMatch) {
        const id = courseMatch[1]
        if (req.method === 'PATCH') return json(await upsertCourse(env, { ...(body as any), id }))
        if (req.method === 'DELETE') { await env.DB.prepare('UPDATE courses SET archived=1 WHERE id=?').bind(id).run(); return new Response(null, { status: 204 }) }
      }

      // ---------------- Tarefas ----------------
      if (path === '/tasks' && req.method === 'GET') {
        const { results } = await env.DB.prepare('SELECT * FROM tasks ORDER BY due_date').all()
        return json(results)
      }
      if (path === '/tasks' && req.method === 'POST') return json(await upsertTask(env, body as any))
      const taskMatch = path.match(/^\/tasks\/(.+)$/)
      if (taskMatch && req.method === 'DELETE') {
        await env.DB.prepare('DELETE FROM tasks WHERE id=?').bind(taskMatch[1]).run()
        return new Response(null, { status: 204 })
      }

      // ---------------- Metas ----------------
      if (path === '/goals' && req.method === 'GET') {
        const { results } = await env.DB.prepare('SELECT * FROM goals WHERE active=1').all()
        return json(results)
      }
      if (path === '/goals' && req.method === 'POST') return json(await upsertGoal(env, body as any))
      const goalMatch = path.match(/^\/goals\/(.+)$/)
      if (goalMatch) {
        const id = goalMatch[1]
        if (req.method === 'PATCH') return json(await upsertGoal(env, { ...(body as any), id }))
        if (req.method === 'DELETE') { await env.DB.prepare('DELETE FROM goals WHERE id=?').bind(id).run(); return new Response(null, { status: 204 }) }
      }

      // ---------------- Sessões ----------------
      if (path === '/sessions/start' && req.method === 'POST') {
        const id = crypto.randomUUID()
        await env.DB.prepare(
          'INSERT INTO study_sessions (id, course_id, status, started_at, focus_seconds, created_at) VALUES (?,?,?,?,0,?)'
        ).bind(id, (body as any).course_id, 'running', nowISO(), nowISO()).run()
        return json(await sessionById(env, id))
      }
      const sMatch = path.match(/^\/sessions\/(.+)\/(pause|resume|complete)$/)
      if (sMatch) return json(await sessionTransition(env, sMatch[1], sMatch[2] as any, (body as any).focus_seconds))
      if (path === '/sessions/sync' && req.method === 'POST') return json(await upsertSession(env, body as any))
      const sDel = path.match(/^\/sessions\/([^/]+)$/)
      if (sDel && req.method === 'DELETE') {
        await env.DB.prepare('DELETE FROM study_sessions WHERE id=?').bind(sDel[1]).run()
        return new Response(null, { status: 204 })
      }
      if (path === '/sessions' && req.method === 'GET') {
        const courseId = url.searchParams.get('course_id')
        const from = url.searchParams.get('from')
        const to = url.searchParams.get('to')
        let q = 'SELECT * FROM study_sessions WHERE 1=1'
        const binds: any[] = []
        if (courseId) { q += ' AND course_id=?'; binds.push(courseId) }
        if (from) { q += ' AND started_at>=?'; binds.push(from) }
        if (to) { q += ' AND started_at<?'; binds.push(to) }
        q += ' ORDER BY started_at DESC'
        const { results } = await env.DB.prepare(q).bind(...binds).all()
        return json(results)
      }

      // ---------------- Stats ----------------
      if (path === '/stats' && req.method === 'GET') return json(await computeStats(env))

      // ---------------- Settings (só preferências não sensíveis; sem /keys) ----------------
      if (path === '/settings' && req.method === 'GET') {
        const { results } = await env.DB.prepare('SELECT key, value FROM settings').all()
        return json(Object.fromEntries((results as any[]).map((r) => [r.key, r.value])))
      }
      if (path === '/settings' && req.method === 'POST') {
        // Allowlist: só preferências não sensíveis (nunca chaves de API — §2).
        const ALLOWED = new Set(['theme', 'auto_save_interval'])
        for (const [key, value] of Object.entries(body as Record<string, unknown>)) {
          if (!ALLOWED.has(key)) continue
          await env.DB.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
            .bind(key, String(value)).run()
        }
        return json({ ok: true })
      }

      return err('Not found', 404)
    } catch (e: any) {
      console.error('Route error:', e?.stack || e?.message || e)
      return err('Erro interno. Tente novamente.', 500)
    }
}

// ---------------- Helpers de upsert (last-write-wins) ----------------
async function upsertCourse(env: Env, c: any) {
  await env.DB.prepare(
    `INSERT INTO courses
       (id,name,shape,notion_parent_id,institution,url,kind,instructor,workload_hours,start_date,end_date,status,created_at,updated_at,archived)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET
       name=excluded.name, shape=excluded.shape, notion_parent_id=excluded.notion_parent_id,
       institution=excluded.institution, url=excluded.url, kind=excluded.kind,
       instructor=excluded.instructor, workload_hours=excluded.workload_hours,
       start_date=excluded.start_date, end_date=excluded.end_date, status=excluded.status,
       updated_at=excluded.updated_at, archived=excluded.archived
     WHERE excluded.updated_at >= courses.updated_at`
  ).bind(
    c.id || crypto.randomUUID(), c.name, c.shape || 'dot', c.notion_parent_id || null,
    c.institution || null, c.url || null, c.kind || null, c.instructor || null,
    c.workload_hours ?? null, c.start_date || null, c.end_date || null, c.status || 'ativo',
    c.created_at || nowISO(), c.updated_at || nowISO(), c.archived || 0
  ).run()
  return c
}
async function upsertGoal(env: Env, g: any) {
  if (g._deleted) { await env.DB.prepare('DELETE FROM goals WHERE id=?').bind(g.id).run(); return { ok: true } }
  await env.DB.prepare(
    `INSERT INTO goals (id,course_id,kind,target,active,created_at) VALUES (?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET kind=excluded.kind, target=excluded.target, active=excluded.active`
  ).bind(g.id || crypto.randomUUID(), g.course_id, g.kind, g.target, g.active ?? 1, g.created_at || nowISO()).run()
  return g
}
async function upsertNote(env: Env, n: any) {
  if (n._deleted) { await env.DB.prepare('DELETE FROM notes WHERE id=?').bind(n.id).run(); return { ok: true } }
  await env.DB.prepare(
    `INSERT INTO notes (id,course_id,title,original_text,enriched_text,tags,notion_page_id,notion_url,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET course_id=excluded.course_id, title=excluded.title,
       original_text=excluded.original_text, enriched_text=excluded.enriched_text, tags=excluded.tags,
       notion_page_id=excluded.notion_page_id, notion_url=excluded.notion_url, updated_at=excluded.updated_at
     WHERE excluded.updated_at >= notes.updated_at`
  ).bind(n.id || crypto.randomUUID(), n.course_id || null, n.title || 'Sem título', n.original_text || '',
    n.enriched_text || null, n.tags || '[]', n.notion_page_id || null, n.notion_url || null,
    n.created_at || nowISO(), n.updated_at || nowISO()).run()
  return n
}
async function upsertTask(env: Env, t: any) {
  if (t._deleted) { await env.DB.prepare('DELETE FROM tasks WHERE id=?').bind(t.id).run(); return { ok: true } }
  await env.DB.prepare(
    `INSERT INTO tasks (id,course_id,title,notes,kind,due_date,priority,status,completed_at,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET course_id=excluded.course_id, title=excluded.title,
       notes=excluded.notes, kind=excluded.kind, due_date=excluded.due_date, priority=excluded.priority,
       status=excluded.status, completed_at=excluded.completed_at, updated_at=excluded.updated_at
     WHERE excluded.updated_at >= tasks.updated_at`
  ).bind(
    t.id || crypto.randomUUID(), t.course_id || null, t.title || 'Sem título', t.notes || null,
    t.kind || null, t.due_date || null, t.priority || 'media', t.status || 'pending',
    t.completed_at || null, t.created_at || nowISO(), t.updated_at || nowISO()
  ).run()
  return t
}
async function upsertSession(env: Env, s: any) {
  await env.DB.prepare(
    `INSERT INTO study_sessions (id,course_id,status,started_at,ended_at,focus_seconds,note_id,created_at)
     VALUES (?,?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET status=excluded.status, ended_at=excluded.ended_at,
       focus_seconds=excluded.focus_seconds, note_id=excluded.note_id`
  ).bind(s.id, s.course_id, s.status, s.started_at, s.ended_at || null, s.focus_seconds || 0, s.note_id || null, s.created_at || nowISO()).run()
  return s
}
async function sessionById(env: Env, id: string) {
  return env.DB.prepare('SELECT * FROM study_sessions WHERE id=?').bind(id).first()
}
async function sessionTransition(env: Env, id: string, op: 'pause' | 'resume' | 'complete', focusSeconds?: number) {
  const s: any = await sessionById(env, id)
  if (!s) throw new Error('Sessão não encontrada')
  if (op === 'pause') await env.DB.prepare('UPDATE study_sessions SET status=?, focus_seconds=? WHERE id=?').bind('paused', focusSeconds ?? s.focus_seconds, id).run()
  if (op === 'resume') await env.DB.prepare('UPDATE study_sessions SET status=? WHERE id=?').bind('running', id).run()
  if (op === 'complete') await env.DB.prepare('UPDATE study_sessions SET status=?, ended_at=?, focus_seconds=? WHERE id=?').bind('completed', nowISO(), focusSeconds ?? s.focus_seconds, id).run()
  return sessionById(env, id)
}

// ---------------- Stats (semana ISO em America/Sao_Paulo ≈ UTC-3) ----------------
async function computeStats(env: Env) {
  const game: any = await env.DB.prepare('SELECT * FROM gamification WHERE id=1').first()
  const now = new Date()
  const wd = (now.getUTCDay() + 6) % 7 // aproxima segunda=0 em UTC
  const todayMidnightUTC = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 3) // 00:00 local
  const monday = new Date(todayMidnightUTC - wd * 86400000).toISOString()
  const nextMonday = new Date(todayMidnightUTC - wd * 86400000 + 7 * 86400000).toISOString()

  const { results: goals } = await env.DB.prepare('SELECT * FROM goals WHERE active=1').all()
  const { results: sessions } = await env.DB.prepare(
    "SELECT course_id, focus_seconds FROM study_sessions WHERE status='completed' AND ended_at>=? AND ended_at<?"
  ).bind(monday, nextMonday).all()
  const { results: courses } = await env.DB.prepare('SELECT id,name FROM courses').all()
  const nameById: Record<string, string> = Object.fromEntries((courses as any[]).map((c) => [c.id, c.name]))

  const weekly = (goals as any[]).map((g) => {
    const cs = (sessions as any[]).filter((s) => s.course_id === g.course_id)
    const progress = g.kind === 'minutes_per_week'
      ? Math.round(cs.reduce((a, s) => a + (s.focus_seconds || 0), 0) / 60)
      : cs.length
    return { course: nameById[g.course_id] || '—', kind: g.kind, target: g.target, progress }
  })
  const { results: achievements } = await env.DB.prepare('SELECT id FROM achievements').all()
  return { xp_total: game?.xp_total ?? 0, streak_count: game?.streak_count ?? 0, weekly, achievements: (achievements as any[]).map((a) => a.id) }
}
