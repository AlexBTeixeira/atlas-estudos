/**
 * Atlas Estudos — Worker (API + proxy seguro). ESPEC §5.
 * Chaves Gemini/Notion = Worker Secrets; nunca trafegam ao cliente.
 * D1 é a fonte canônica; o cliente é local-first e sincroniza via outbox.
 */
import { enrichText, generateTags, generateTitle, summarizeWeek, providerKeyMissing, generateReviewItems } from './ai'
import * as notion from './notion'
import * as places from './places'
import * as disciplines from './disciplines'
import * as portal from './portal'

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
  // ---- Lugares (segundo app do hub) ----
  PHOTOS?: R2Bucket         // bucket das fotos dos lugares (bytes; o D1 guarda só o metadado)
  GOOGLE_MAPS_API_KEY?: string // Worker Secret — busca de lugares no Google Places
  // ---- Disciplinas / portal ----
  FILES?: R2Bucket          // bucket dos arquivos das disciplinas (PDF, legendas…)
  RUNNER_TOKEN?: string     // Worker Secret — token dos agentes locais (só /api/portal/agent/*)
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

/**
 * Erros de BANCO que o cliente precisa ver para conseguir resolver.
 *
 * O resto da API sanitiza erro (detalhe vai só ao log) e isso continua valendo
 * para o proxy de IA, onde a mensagem do provedor pode carregar contexto da
 * requisição. Aqui é o contrário: um `INSERT` recusado por FK ou por uma tabela
 * de migração que nunca foi aplicada no D1 remoto vira uma pendência ETERNA no
 * outbox do cliente, e um "Erro interno. Tente novamente." genérico esconde
 * justamente a única informação que resolveria. O que vaza é o nome de uma
 * tabela/coluna do nosso próprio schema — não é segredo.
 */
function dbUserError(e: any): { message: string; status: number } | null {
  const m = String(e?.message || e)
  const tabela = m.match(/no such table:\s*([\w.]+)/i)
  if (tabela) {
    return {
      message: `A tabela "${tabela[1]}" não existe no banco do servidor. Rode a migração correspondente (npm run db:migrate…:remote).`,
      status: 422
    }
  }
  const coluna = m.match(/no such column:\s*([\w.]+)/i)
  if (coluna) {
    return {
      message: `A coluna "${coluna[1]}" não existe no banco do servidor. Falta rodar uma migração (worker/migrations).`,
      status: 422
    }
  }
  if (/FOREIGN KEY constraint failed/i.test(m)) {
    return {
      message: 'O registro depende de outro que não está no servidor (normalmente o curso). Use "Reenviar tudo ao servidor" — se persistir, o pai não existe mais em lugar nenhum.',
      status: 422
    }
  }
  const notNull = m.match(/NOT NULL constraint failed:\s*([\w.]+)/i)
  if (notNull) {
    return { message: `O campo obrigatório "${notNull[1]}" veio vazio neste registro.`, status: 422 }
  }
  if (/UNIQUE constraint failed:\s*disciplines\.portal_key/i.test(m)) {
    return { message: 'Já existe outra disciplina com este número neste programa.', status: 409 }
  }
  if (/D1_TYPE_ERROR|Type .* not supported/i.test(m)) {
    return { message: 'Um campo deste registro está num formato que o banco não aceita.', status: 422 }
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
    'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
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

/**
 * Portão de acesso. Devolve QUEM está chamando:
 *  - 'app'    — o app (APP_ACCESS_TOKEN por Bearer ou cookie). Sem o segredo
 *               configurado, a API fica aberta (dev) e todo mundo é 'app'.
 *  - 'runner' — um agente local do portal (RUNNER_TOKEN). Só enxerga
 *               /api/portal/agent/*: o token fica no .env de cada máquina e não
 *               deve servir para ler notas nem apagar nada.
 *  - null     — recusado.
 */
/**
 * O que o RUNNER_TOKEN alcança. Além da fila (`/api/portal/agent/*`), a tarefa
 * "Buscar arquivos" precisa de DUAS rotas da interface: ler o que já existe
 * (`GET /disciplines/bundle`, para não reenviar o mesmo PDF) e enviar o arquivo
 * (`PUT /files/:id`, dedup por sha256 no servidor). Sem elas o token separado
 * — o que se põe numa VM, longe do app — quebrava justo essa tarefa com 403.
 * Nada aqui lê nota nem apaga coisa alguma.
 */
function runnerMayCall(method: string, path: string): boolean {
  if (path.startsWith('/api/portal/agent/')) return true
  if (method === 'GET' && path === '/api/disciplines/bundle') return true
  if (method === 'PUT' && /^\/api\/files\/[\w-]+$/.test(path)) return true
  return false
}

function authorized(req: Request, env: Env): 'app' | 'runner' | null {
  const auth = req.headers.get('Authorization') || ''
  const m = auth.match(/^Bearer\s+(.+)$/i)
  const bearer = m ? m[1] : ''
  if (bearer && env.RUNNER_TOKEN && safeEqual(bearer, env.RUNNER_TOKEN)) return 'runner'
  const token = env.APP_ACCESS_TOKEN
  if (!token) return 'app'
  if (bearer && safeEqual(bearer, token)) return 'app'
  const cookie = req.headers.get('Cookie') || ''
  const cm = cookie.match(/(?:^|;\s*)atlas_token=([^;]+)/)
  if (cm && safeEqual(decodeURIComponent(cm[1]), token)) return 'app'
  return null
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

/**
 * Vocabulário de tags já em uso, lido do D1 e ordenado por frequência.
 *
 * Vai no prompt de geração de tags para as etiquetas novas CONVERGIREM com as
 * antigas em vez de cada nota inventar a sua ("cultura analítica" vs. "cultura
 * organizacional"). É leitura pura — nunca escreve nada.
 */
async function tagVocabulary(env: Env, limit = 120): Promise<string[]> {
  try {
    const { results } = await env.DB
      .prepare("SELECT tags FROM notes WHERE tags IS NOT NULL AND tags != '[]'")
      .all<any>()
    const freq = new Map<string, number>()
    for (const row of results || []) {
      try {
        const arr = JSON.parse(row.tags || '[]')
        if (!Array.isArray(arr)) continue
        for (const t of arr) {
          const k = String(t).trim().toLowerCase()
          if (k) freq.set(k, (freq.get(k) || 0) + 1)
        }
      } catch { /* tag malformada: ignora */ }
    }
    return [...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([t]) => t)
  } catch { return [] }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url)
    const cors = corsHeaders(req, env)
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors })

    // Não-API → serve o PWA estático (dist/). SPA fallback cuida das rotas do app.
    if (!url.pathname.startsWith('/api')) return env.ASSETS.fetch(req)

    // Portão de acesso: se APP_ACCESS_TOKEN estiver configurado, exige token válido.
    const role = authorized(req, env)
    if (!role) return withCors(err('Não autorizado.', 401), cors)
    if (role === 'runner' && !runnerMayCall(req.method, url.pathname)) {
      return withCors(err('O token do agente só acessa as rotas do agente (fila, progresso e envio de arquivos).', 403), cors)
    }

    const res = await routeApi(req, env, url).catch((e: any) => {
      console.error('API error:', e?.stack || e?.message || e)
      return err('Erro interno. Tente novamente.', 500)
    })
    return withCors(res, cors)
  }
}

async function routeApi(req: Request, env: Env, url: URL): Promise<Response> {
    const path = url.pathname.replace(/^\/api/, '')

    // Upload de foto: o corpo são BYTES, não JSON. Tem de ser tratado antes do
    // parse abaixo — `req.json()` consumiria o stream e a imagem chegaria vazia.
    const photoPut = path.match(/^\/places\/photos\/([\w-]+)$/)
    if (photoPut && req.method === 'PUT') {
      try {
        const buf = await req.arrayBuffer()
        return json(await places.putPhoto(env, {
          id: photoPut[1],
          placeId: url.searchParams.get('place_id') || '',
          visitId: url.searchParams.get('visit_id') || null,
          contentType: req.headers.get('Content-Type') || 'image/jpeg',
          body: buf,
          size: buf.byteLength
        }))
      } catch (e: any) {
        if (e?.userMessage) return err(e.userMessage, e.status || 400)
        const ue = dbUserError(e)
        if (ue) return err(ue.message, ue.status)
        console.error('photo upload:', e?.stack || e?.message || e)
        return err('Não foi possível guardar a foto.', 500)
      }
    }

    // Arquivo de disciplina: mesmo motivo — o corpo são bytes e vai em STREAM
    // direto para o R2 (um e-book de 30 MB não precisa passar inteiro pela memória).
    const fileBytes = path.match(/^\/files\/([\w-]+)$/)
    if (fileBytes && req.method === 'PUT') {
      try {
        return json(await disciplines.putFile(env, req, {
          id: fileBytes[1],
          disciplineId: url.searchParams.get('discipline_id') || '',
          name: url.searchParams.get('name') || 'arquivo',
          kind: url.searchParams.get('kind') || 'outro',
          sha256: (url.searchParams.get('sha256') || '').toLowerCase() || null
        }))
      } catch (e: any) {
        if (e?.userMessage) return err(e.userMessage, e.status || 400)
        const ue = dbUserError(e)
        if (ue) return err(ue.message, ue.status)
        console.error('file upload:', e?.stack || e?.message || e)
        return err('Não foi possível guardar o arquivo.', 500)
      }
    }
    if (fileBytes && req.method === 'GET') {
      return disciplines.getFile(env, req, fileBytes[1], url.searchParams.get('download') === '1')
    }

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
          const vocab = await tagVocabulary(env) // tags já em uso → convergência
          const [tags, title] = await Promise.all([
            generateTags(env, text, provider, vocab), // curadoria: 4–6 tags (falha silenciosa)
            generateTitle(env, text, provider) // título descritivo (falha silenciosa → '')
          ])
          return json({ enriched_text, tags, title })
        } catch (e: any) {
          const ue = aiUserError(e)
          if (ue) return err(ue.message, ue.status)
          throw e // erros desconhecidos caem no catch global (500)
        }
      }

      // Só as tags (sem enriquecer): usado para dar tags a notas antigas e como
      // rede de segurança quando o enrich devolve a lista vazia. Bem mais barato
      // que um /ai/enrich completo — é uma chamada curta sobre 6k chars.
      if (path === '/ai/tags' && req.method === 'POST') {
        const text = (body as any).text || ''
        if (text.length > MAX_ENRICH_CHARS) return err('Texto muito longo para gerar tags.', 413)
        const provider = (body as any).provider
        const missing = providerKeyMissing(env, provider)
        if (missing) return err(missing, 400)
        const limit = Number(env.AI_RATE_LIMIT) || 20
        const ip = req.headers.get('cf-connecting-ip') || 'local'
        if (!(await withinRateLimit(env, `tags:${ip}`, limit))) {
          return err('Muitas solicitações de IA. Aguarde um minuto.', 429)
        }
        try {
          return json({ tags: await generateTags(env, text, provider, await tagVocabulary(env)) })
        } catch (e: any) {
          const ue = aiUserError(e)
          if (ue) return err(ue.message, ue.status)
          throw e
        }
      }

      // Material de revisão (questões objetivas + flashcards) de UMA nota.
      // Chamada separada do /ai/enrich de propósito: o enriquecimento devolve o
      // texto rápido e a geração de revisão roda depois, sem segurar a tela.
      if (path === '/ai/review-items' && req.method === 'POST') {
        const text = (body as any).text || ''
        if (text.length > MAX_ENRICH_CHARS) return err('Texto muito longo para gerar revisão.', 413)
        const provider = (body as any).provider
        const missing = providerKeyMissing(env, provider)
        if (missing) return err(missing, 400)
        const limit = Number(env.AI_RATE_LIMIT) || 20
        const ip = req.headers.get('cf-connecting-ip') || 'local'
        if (!(await withinRateLimit(env, `review:${ip}`, limit))) {
          return err('Muitas solicitações de IA. Aguarde um minuto.', 429)
        }
        try {
          return json(await generateReviewItems(env, { title: (body as any).title, text }, provider))
        } catch (e: any) {
          const ue = aiUserError(e)
          if (ue) return err(ue.message, ue.status)
          if (/curta demais|itens válidos/i.test(String(e?.message || ''))) return err(String(e.message), 422)
          throw e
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

      // ---------------- Revisão (itens + histórico de respostas) ----------------
      if (path === '/review-items' && req.method === 'GET') {
        const { results } = await env.DB.prepare('SELECT * FROM review_items ORDER BY due_date').all()
        return json(results)
      }
      if (path === '/review-items' && req.method === 'POST') {
        // Aceita um item só ou um lote { items: [...] }: gerar uma nota inteira
        // produz ~15 itens de uma vez; subir 15 requisições seria desperdício.
        const payload = body as any
        const items = Array.isArray(payload?.items) ? payload.items : [payload]
        for (const it of items) await upsertReviewItem(env, it)
        return json({ ok: true, count: items.length })
      }
      const riMatch = path.match(/^\/review-items\/(.+)$/)
      if (riMatch && req.method === 'DELETE') {
        await env.DB.prepare('DELETE FROM review_items WHERE id=?').bind(riMatch[1]).run()
        return new Response(null, { status: 204 })
      }

      if (path === '/review-logs' && req.method === 'GET') {
        // `since` ('YYYY-MM-DD') limita a descida: o cliente só precisa da janela
        // recente para a meta diária e o streak, não do histórico inteiro.
        const since = url.searchParams.get('since')
        const q = since
          ? env.DB.prepare('SELECT * FROM review_logs WHERE day>=? ORDER BY rated_at').bind(since)
          : env.DB.prepare('SELECT * FROM review_logs ORDER BY rated_at DESC LIMIT 5000')
        const { results } = await q.all()
        return json(results)
      }
      if (path === '/review-logs' && req.method === 'POST') {
        const payload = body as any
        const logs = Array.isArray(payload?.logs) ? payload.logs : [payload]
        for (const l of logs) await insertReviewLog(env, l)
        return json({ ok: true, count: logs.length })
      }

      // ---------------- Lugares (MyPlaces) ----------------
      // Pacote unico: sao seis tabelas pequenas e o custo real de sincronizar e
      // o numero de idas ao servidor, nao o volume. Seis GETs para desenhar a
      // primeira tela seria seis vezes a latencia por nada.
      if (path === '/places/bundle' && req.method === 'GET') {
        const [pl, vs, ph, ls, cs, st, ac] = await Promise.all([
          env.DB.prepare('SELECT * FROM places ORDER BY updated_at DESC').all(),
          env.DB.prepare('SELECT * FROM place_visits ORDER BY date DESC').all(),
          env.DB.prepare('SELECT * FROM place_photos ORDER BY created_at').all(),
          env.DB.prepare('SELECT * FROM place_lists ORDER BY created_at').all(),
          env.DB.prepare('SELECT * FROM place_categories ORDER BY created_at').all(),
          env.DB.prepare('SELECT * FROM place_subtypes ORDER BY created_at').all(),
          env.DB.prepare('SELECT * FROM place_achievements').all()
        ])
        return json({
          places: pl.results, visits: vs.results, photos: ph.results,
          lists: ls.results, categories: cs.results, subtypes: st.results,
          achievements: ac.results
        })
      }

      if (path === '/places' && req.method === 'POST') return json(await upsertPlace(env, body as any))
      if (path === '/places/visits' && req.method === 'POST') return json(await upsertPlaceVisit(env, body as any))
      if (path === '/places/lists' && req.method === 'POST') return json(await upsertPlaceList(env, body as any))
      if (path === '/places/categories' && req.method === 'POST') return json(await upsertPlaceCategory(env, body as any))
      if (path === '/places/subtypes' && req.method === 'POST') return json(await upsertPlaceSubtype(env, body as any))
      if (path === '/places/achievements' && req.method === 'POST') {
        const a = body as any
        // Append-only por slug: reenviar o outbox nao pode "redesbloquear" nada.
        await env.DB.prepare('INSERT OR IGNORE INTO place_achievements (id, unlocked_at) VALUES (?,?)')
          .bind(a.id, a.unlocked_at || nowISO()).run()
        return json({ ok: true })
      }

      // Metadado da foto pelo outbox. Serve so para EXCLUIR: a criacao acontece
      // no PUT com os bytes, que ja grava a linha - mandar o metadado antes
      // criaria uma referencia para um objeto que ainda nao existe no R2.
      if (path === '/places/photos/meta' && req.method === 'POST') {
        const f = body as any
        if (f?._deleted) return json(await places.deletePhoto(env, f.id))
        return json({ ok: true, ignored: true })
      }

      const photoGet = path.match(/^\/places\/photos\/([\w-]+)$/)
      if (photoGet && req.method === 'GET') return places.getPhoto(env, photoGet[1])
      if (photoGet && req.method === 'DELETE') return json(await places.deletePhoto(env, photoGet[1]))

      if (path === '/places/geocode' && req.method === 'GET') {
        const q = url.searchParams.get('q') || ''
        if (!q.trim()) return err('Informe um endereco.', 400)
        return json(await places.geocode(env, q))
      }

      // Coordenada → endereço: alimenta o "marcar no mapa" do cadastro.
      if (path === '/places/reverse' && req.method === 'GET') {
        const lat = Number(url.searchParams.get('lat'))
        const lng = Number(url.searchParams.get('lng'))
        if (!isFinite(lat) || !isFinite(lng)) return err('Coordenada invalida.', 400)
        return json(await places.reverseGeocode(env, lat, lng))
      }

      if (path === '/places/google-search' && req.method === 'GET') {
        const q = url.searchParams.get('q') || ''
        if (!q.trim()) return json([])
        // Bucket proprio: a busca do Google custa dinheiro por chamada e nao pode
        // dividir cota com o enriquecimento de notas.
        const ip = req.headers.get('CF-Connecting-IP') || 'anon'
        const limit = parseInt(env.AI_RATE_LIMIT || '20', 10)
        if (!(await withinRateLimit(env, `gplaces:${ip}`, limit))) {
          return err('Muitas buscas seguidas. Espere um minuto.', 429)
        }
        const nearRaw = url.searchParams.get('near')
        const near = nearRaw
          ? { lat: Number(nearRaw.split(',')[0]), lng: Number(nearRaw.split(',')[1]) }
          : undefined
        return json(await places.googleSearch(env, q, near && isFinite(near.lat) ? near : undefined))
      }

      if (path === '/places/google-photo' && req.method === 'GET') {
        const name = url.searchParams.get('name') || ''
        return places.googlePhoto(env, name)
      }

      // ---------------- Disciplinas + arquivos ----------------
      if (path === '/disciplines/bundle' && req.method === 'GET') return json(await disciplines.bundle(env))
      if (path === '/disciplines' && req.method === 'POST') return json(await disciplines.upsertDiscipline(env, body as any))
      const discDel = path.match(/^\/disciplines\/([\w-]+)$/)
      if (discDel && req.method === 'DELETE') return json(await disciplines.deleteDiscipline(env, discDel[1]))

      const fileMatch = path.match(/^\/files\/([\w-]+)$/)
      if (fileMatch && req.method === 'PATCH') return json(await disciplines.patchFile(env, fileMatch[1], body))
      if (fileMatch && req.method === 'DELETE') return json(await disciplines.deleteFile(env, fileMatch[1]))

      // ---------------- Portal (fila app → agentes locais) ----------------
      if (path === '/portal/config' && req.method === 'GET') return json(await disciplines.getPortalConfig(env))
      if (path === '/portal/config' && req.method === 'POST') return json(await disciplines.setPortalConfig(env, body as any))
      if (path === '/portal/jobs' && req.method === 'GET') {
        return json(await portal.listJobs(env, { disciplineId: url.searchParams.get('discipline_id') }))
      }
      if (path === '/portal/jobs' && req.method === 'POST') return json(await portal.createJob(env, body))
      if (path === '/portal/jobs' && req.method === 'DELETE') return json(await portal.clearFinishedJobs(env))
      if (path === '/portal/overview' && req.method === 'GET') return json(await portal.queueOverview(env))
      const jobCancel = path.match(/^\/portal\/jobs\/([\w-]+)\/cancel$/)
      if (jobCancel && req.method === 'POST') return json(await portal.cancelJob(env, jobCancel[1]))
      const jobOne = path.match(/^\/portal\/jobs\/([\w-]+)$/)
      if (jobOne && req.method === 'PATCH') return json(await portal.rescheduleJob(env, jobOne[1], body))
      if (path === '/portal/plans' && req.method === 'POST') return json(await portal.createPlan(env, body))
      const planOne = path.match(/^\/portal\/plans\/([\w-]+)$/)
      if (planOne && req.method === 'DELETE') return json(await portal.cancelPlan(env, planOne[1]))
      const agentDel = path.match(/^\/portal\/agents\/([\w-]+)$/)
      if (agentDel && req.method === 'DELETE') return json(await portal.forgetAgent(env, agentDel[1]))

      // Rotas do agente local (aceitam o RUNNER_TOKEN)
      if (path === '/portal/agent/hello' && req.method === 'POST') {
        return json({ agent: await portal.agentHello(env, body), config: await disciplines.getPortalConfig(env) })
      }
      if (path === '/portal/agent/claim' && req.method === 'POST') return json(await portal.claimJob(env, body))
      const agentJob = path.match(/^\/portal\/agent\/jobs\/([\w-]+)\/(progress|finish)$/)
      if (agentJob && req.method === 'POST') {
        return json(agentJob[2] === 'progress'
          ? await portal.jobProgress(env, agentJob[1], body)
          : await portal.finishJob(env, agentJob[1], body))
      }
      if (path === '/portal/agent/progress' && req.method === 'POST') return json(await portal.ingestProgress(env, body))
      if (path === '/portal/agent/agenda' && req.method === 'POST') return json(await portal.ingestAgenda(env, body))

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
      // Erro que o proprio modulo marcou como acionavel (chave ausente, API do
      // Google desabilitada, cota estourada). Mesma excecao deliberada do
      // dbUserError: esconder isso deixaria a pessoa sem a unica informacao que
      // resolve. O detalhe do provedor continua indo so para o log.
      if (e?.userMessage) return err(e.userMessage, e.status || 400)
      const ue = dbUserError(e)
      if (ue) return err(ue.message, ue.status)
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
    `INSERT INTO notes (id,course_id,discipline_id,title,original_text,enriched_text,tags,notion_page_id,notion_url,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET course_id=excluded.course_id, discipline_id=excluded.discipline_id, title=excluded.title,
       original_text=excluded.original_text, enriched_text=excluded.enriched_text, tags=excluded.tags,
       notion_page_id=excluded.notion_page_id, notion_url=excluded.notion_url, updated_at=excluded.updated_at
     WHERE excluded.updated_at >= notes.updated_at`
  ).bind(n.id || crypto.randomUUID(), n.course_id || null, n.discipline_id || null, n.title || 'Sem título', n.original_text || '',
    n.enriched_text || null, n.tags || '[]', n.notion_page_id || null, n.notion_url || null,
    n.created_at || nowISO(), n.updated_at || nowISO()).run()
  return n
}
async function upsertTask(env: Env, t: any) {
  if (t._deleted) { await env.DB.prepare('DELETE FROM tasks WHERE id=?').bind(t.id).run(); return { ok: true } }
  await env.DB.prepare(
    `INSERT INTO tasks (id,course_id,discipline_id,title,notes,kind,due_date,priority,status,completed_at,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET course_id=excluded.course_id, discipline_id=excluded.discipline_id, title=excluded.title,
       notes=excluded.notes, kind=excluded.kind, due_date=excluded.due_date, priority=excluded.priority,
       status=excluded.status, completed_at=excluded.completed_at, updated_at=excluded.updated_at
     WHERE excluded.updated_at >= tasks.updated_at`
  ).bind(
    t.id || crypto.randomUUID(), t.course_id || null, t.discipline_id || null, t.title || 'Sem título', t.notes || null,
    t.kind || null, t.due_date || null, t.priority || 'media', t.status || 'pending',
    t.completed_at || null, t.created_at || nowISO(), t.updated_at || nowISO()
  ).run()
  return t
}
async function upsertReviewItem(env: Env, r: any) {
  if (r?._deleted) { await env.DB.prepare('DELETE FROM review_items WHERE id=?').bind(r.id).run(); return { ok: true } }
  await env.DB.prepare(
    `INSERT INTO review_items
       (id,note_id,course_id,discipline_id,kind,front,back,options,answer_index,source,due_date,interval_days,ease,reps,lapses,last_grade,last_reviewed_at,state,suspended,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET
       note_id=excluded.note_id, course_id=excluded.course_id, discipline_id=excluded.discipline_id, kind=excluded.kind,
       front=excluded.front, back=excluded.back, options=excluded.options,
       answer_index=excluded.answer_index, source=excluded.source,
       due_date=excluded.due_date, interval_days=excluded.interval_days, ease=excluded.ease,
       reps=excluded.reps, lapses=excluded.lapses, last_grade=excluded.last_grade,
       last_reviewed_at=excluded.last_reviewed_at, state=excluded.state,
       suspended=excluded.suspended, updated_at=excluded.updated_at
     WHERE excluded.updated_at >= review_items.updated_at`
  ).bind(
    r.id || crypto.randomUUID(), r.note_id || null, r.course_id || null, r.discipline_id || null, r.kind || 'flashcard',
    r.front || '', r.back || null, typeof r.options === 'string' ? r.options : JSON.stringify(r.options || []),
    r.answer_index ?? null, r.source || null, r.due_date || null, r.interval_days ?? 0, r.ease ?? 2.5,
    r.reps ?? 0, r.lapses ?? 0, r.last_grade ?? null, r.last_reviewed_at || null,
    r.state || 'new', r.suspended ?? 0, r.created_at || nowISO(), r.updated_at || nowISO()
  ).run()
  return r
}

// ---------------------------------------------------------------- Lugares
// Todos seguem o mesmo last-write-wins do resto (WHERE excluded.updated_at >= ...)
// e aceitam o tombstone { id, _deleted: true } como exclusao - o mesmo contrato
// que o outbox do cliente ja usa para notas e tarefas.

async function upsertPlace(env: Env, p: any) {
  if (p?._deleted) {
    // As fotos precisam sair do R2 a mao: a FK do D1 derruba o metadado, mas o
    // objeto no bucket nao tem FK nenhuma e ficaria orfao ocupando espaco.
    const { results } = await env.DB.prepare('SELECT id FROM place_photos WHERE place_id = ?').bind(p.id).all<any>()
    for (const row of results || []) await places.deletePhoto(env, row.id)
    await env.DB.prepare('DELETE FROM places WHERE id=?').bind(p.id).run()
    return { ok: true }
  }
  await env.DB.prepare(
    `INSERT INTO places (id,name,category,subtype,city,address,lat,lng,notes,rating,tags,is_favorite,status,
       cover_photo_id,is_permanently_closed,closed_at,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET name=excluded.name, category=excluded.category,
       subtype=excluded.subtype, city=excluded.city,
       address=excluded.address, lat=excluded.lat, lng=excluded.lng, notes=excluded.notes,
       rating=excluded.rating, tags=excluded.tags, is_favorite=excluded.is_favorite,
       status=excluded.status, cover_photo_id=excluded.cover_photo_id,
       is_permanently_closed=excluded.is_permanently_closed, closed_at=excluded.closed_at,
       updated_at=excluded.updated_at
     WHERE excluded.updated_at >= places.updated_at`
  ).bind(
    p.id || crypto.randomUUID(), p.name || 'Sem nome', p.category || 'other',
    p.subtype || '', p.city || '', p.address || '',
    p.lat ?? null, p.lng ?? null, p.notes || '', p.rating ?? 0,
    typeof p.tags === 'string' ? p.tags : JSON.stringify(p.tags || []),
    p.is_favorite ? 1 : 0, p.status || 'visited', p.cover_photo_id || null,
    p.is_permanently_closed ? 1 : 0, p.closed_at || null,
    p.created_at || nowISO(), p.updated_at || nowISO()
  ).run()
  return p
}

async function upsertPlaceVisit(env: Env, v: any) {
  if (v?._deleted) {
    await env.DB.prepare('DELETE FROM place_visits WHERE id=?').bind(v.id).run()
    return { ok: true }
  }
  // `companions` (lista) e a fonte da verdade; `companion` (singular) guarda o
  // primeiro dela e existe para os registros antigos e para um cliente com a
  // versao anterior continuarem coerentes — ver worker/migrations/0005.
  const companions: string[] = Array.isArray(v.companions)
    ? v.companions.map((c: any) => String(c)).filter(Boolean)
    : parseJsonArray(v.companions)
  const primary = companions[0] ?? v.companion ?? null
  await env.DB.prepare(
    `INSERT INTO place_visits (id,place_id,date,rating,comment,companion,companions,poa_em_dobro,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET place_id=excluded.place_id, date=excluded.date,
       rating=excluded.rating, comment=excluded.comment, companion=excluded.companion,
       companions=excluded.companions,
       poa_em_dobro=excluded.poa_em_dobro, updated_at=excluded.updated_at
     WHERE excluded.updated_at >= place_visits.updated_at`
  ).bind(
    v.id || crypto.randomUUID(), v.place_id, v.date || nowISO(), v.rating ?? 0,
    v.comment || '', primary, JSON.stringify(companions), v.poa_em_dobro ? 1 : 0,
    v.created_at || nowISO(), v.updated_at || nowISO()
  ).run()
  return v
}

async function upsertPlaceList(env: Env, l: any) {
  if (l?._deleted) {
    await env.DB.prepare('DELETE FROM place_lists WHERE id=?').bind(l.id).run()
    return { ok: true }
  }
  await env.DB.prepare(
    `INSERT INTO place_lists (id,name,description,emoji,place_ids,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET name=excluded.name, description=excluded.description,
       emoji=excluded.emoji, place_ids=excluded.place_ids, updated_at=excluded.updated_at
     WHERE excluded.updated_at >= place_lists.updated_at`
  ).bind(
    l.id || crypto.randomUUID(), l.name || 'Sem nome', l.description || '', l.emoji || '\u2b50',
    typeof l.place_ids === 'string' ? l.place_ids : JSON.stringify(l.place_ids || []),
    l.created_at || nowISO(), l.updated_at || nowISO()
  ).run()
  return l
}

async function upsertPlaceCategory(env: Env, c: any) {
  if (c?._deleted) {
    await env.DB.prepare('DELETE FROM place_categories WHERE id=?').bind(c.id).run()
    return { ok: true }
  }
  await env.DB.prepare(
    `INSERT INTO place_categories (id,name,icon,color_light,color_dark,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET name=excluded.name, icon=excluded.icon,
       color_light=excluded.color_light, color_dark=excluded.color_dark, updated_at=excluded.updated_at
     WHERE excluded.updated_at >= place_categories.updated_at`
  ).bind(
    c.id || crypto.randomUUID(), c.name || 'Sem nome', c.icon || 'star',
    c.color_light || '#0d0d0f', c.color_dark || '#f5f5f4',
    c.created_at || nowISO(), c.updated_at || nowISO()
  ).run()
  return c
}

/**
 * Subtipo de categoria. O id vem do cliente e e DETERMINISTICO
 * (`categoria--slug`): dois aparelhos que criam "Sushi" offline convergem para
 * a mesma linha aqui, em vez de virarem dois subtipos identicos.
 */
async function upsertPlaceSubtype(env: Env, t: any) {
  if (t?._deleted) {
    await env.DB.prepare('DELETE FROM place_subtypes WHERE id=?').bind(t.id).run()
    return { ok: true }
  }
  await env.DB.prepare(
    `INSERT INTO place_subtypes (id,category,name,created_at,updated_at)
     VALUES (?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET category=excluded.category, name=excluded.name,
       updated_at=excluded.updated_at
     WHERE excluded.updated_at >= place_subtypes.updated_at`
  ).bind(
    t.id, t.category || 'other', t.name || 'Sem nome',
    t.created_at || nowISO(), t.updated_at || nowISO()
  ).run()
  return t
}

/** Array vindo como string JSON do cliente (ou ja como array). Nunca lanca. */
function parseJsonArray(raw: any): string[] {
  if (Array.isArray(raw)) return raw.map((x) => String(x)).filter(Boolean)
  if (typeof raw !== 'string' || !raw.trim()) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.map((x) => String(x)).filter(Boolean) : []
  } catch { return [] }
}

/** Log de resposta é append-only: reenvio do outbox não pode duplicar a linha. */
async function insertReviewLog(env: Env, l: any) {
  await env.DB.prepare(
    `INSERT OR IGNORE INTO review_logs (id,item_id,note_id,course_id,kind,grade,correct,seconds,day,rated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)`
  ).bind(
    l.id || crypto.randomUUID(), l.item_id, l.note_id || null, l.course_id || null, l.kind || null,
    l.grade ?? 0, l.correct ?? null, l.seconds ?? 0, l.day, l.rated_at || nowISO()
  ).run()
  return l
}

async function upsertSession(env: Env, s: any) {
  await env.DB.prepare(
    `INSERT INTO study_sessions (id,course_id,discipline_id,status,started_at,ended_at,focus_seconds,note_id,created_at)
     VALUES (?,?,?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET status=excluded.status, ended_at=excluded.ended_at,
       focus_seconds=excluded.focus_seconds, note_id=excluded.note_id, discipline_id=excluded.discipline_id`
  ).bind(s.id, s.course_id, s.discipline_id || null, s.status, s.started_at, s.ended_at || null, s.focus_seconds || 0, s.note_id || null, s.created_at || nowISO()).run()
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
