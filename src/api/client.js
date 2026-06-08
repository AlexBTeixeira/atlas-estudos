import { db, getSetting } from '../db/db.js'

/**
 * Cliente do Worker (ESPEC §5). Princípio local-first: escritas vão primeiro
 * ao IndexedDB; aqui só ficam (a) chamadas que EXIGEM servidor — IA e Notion,
 * cujas chaves são Worker Secrets — e (b) o flush do outbox para sincronizar.
 *
 * NUNCA enviamos api_key do cliente: Gemini e Notion são segredos do Worker.
 */
const BASE = '/api'

/**
 * Token de ACESSO AO APP (não é chave de terceiros — §2 trata de Gemini/Notion).
 * Guardado em localStorage; enviado como Bearer quando o Worker exige (APP_ACCESS_TOKEN).
 */
const TOKEN_KEY = 'atlas_token'
export const getAppToken = () => {
  try { return localStorage.getItem(TOKEN_KEY) || '' } catch { return '' }
}
export const setAppToken = (token) => {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token)
    else localStorage.removeItem(TOKEN_KEY)
  } catch {}
}

// Sinaliza ao app o estado de autorização (banner em Configurações). Só dispara na transição.
let lastUnauthorized = false
function signalAuth(unauthorized) {
  if (unauthorized === lastUnauthorized) return
  lastUnauthorized = unauthorized
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(unauthorized ? 'atlas:unauthorized' : 'atlas:authorized'))
  }
}

async function req(path, { method = 'GET', body } = {}) {
  const headers = {}
  if (body) headers['Content-Type'] = 'application/json'
  const token = getAppToken()
  if (token) headers['Authorization'] = `Bearer ${token}`
  const res = await fetch(BASE + path, {
    method,
    headers: Object.keys(headers).length ? headers : undefined,
    body: body ? JSON.stringify(body) : undefined
  })
  if (!res.ok) {
    let detail = ''
    try { detail = (await res.json()).error || '' } catch {}
    if (res.status === 401) {
      signalAuth(true)
      detail = detail || 'Não autorizado. Defina o token de acesso em Configurações.'
    }
    throw new Error(`${res.status} ${detail}`.trim())
  }
  signalAuth(false)
  return res.status === 204 ? null : res.json()
}

export const api = {
  online: () => navigator.onLine,

  // ---- Leitura do servidor (pull/descida) p/ sincronizar entre dispositivos ----
  getCourses: () => req('/courses'),
  getGoals: () => req('/goals'),
  getNotes: () => req('/notes'),
  getSessions: () => req('/sessions'),
  getTasks: () => req('/tasks'),

  // ---- IA (loading prolongado é esperado aqui; chave = secret do Worker) ----
  // `provider` é a preferência local do app (toggle em Configurações); o Worker despacha.
  enrich: async ({ text, course_id, images }) => {
    const provider = await getSetting('ai_provider', 'gemini')
    return req('/ai/enrich', { method: 'POST', body: { text, course_id, images, provider } })
  },
  weeklySummary: async (notes) => {
    const provider = await getSetting('ai_provider', 'gemini')
    return req('/ai/weekly-summary', { method: 'POST', body: { notes, provider } })
  },

  // ---- Notion ----
  notion: {
    searchPages: () => req('/notion/search-pages', { method: 'POST', body: {} }),
    listDatabases: (page_id) => req('/notion/list-databases', { method: 'POST', body: { page_id } }),
    listPages: (database_id) => req('/notion/list-pages', { method: 'POST', body: { database_id } }),
    appendToPage: (page_id, enriched_text) =>
      req('/notion/append-to-page', { method: 'POST', body: { page_id, enriched_text } }),
    createPage: (enriched_text, page_title, parent_id) =>
      req('/notion/create-page', { method: 'POST', body: { enriched_text, page_title, parent_id } }),
    previewJson: (enriched_text, page_title, parent_id) =>
      req('/notion/preview-json', { method: 'POST', body: { enriched_text, page_title, parent_id } })
  },

  // ---- Stats agregados (o Worker recomputa sobre o D1) ----
  stats: () => req('/stats')
}

/**
 * Outbox: enfileira mutações feitas offline para reenvio (last-write-wins por updated_at).
 */
export async function enqueue(entity, op, payload, ref_id) {
  await db.outbox.add({ entity, op, payload, ref_id, created_at: new Date().toISOString() })
}

let flushing = false
export async function flushOutbox() {
  if (flushing || !navigator.onLine) return
  flushing = true
  try {
    const items = await db.outbox.orderBy('seq').toArray()
    for (const item of items) {
      const path = OUTBOX_ROUTES[`${item.entity}:${item.op}`]
      if (!path) { await db.outbox.delete(item.seq); continue }
      try {
        await req(path.method ? path.path(item) : path, {
          method: path.method || 'POST',
          body: item.payload
        })
        await db.outbox.delete(item.seq)
      } catch (e) {
        // Rede caiu / servidor inalcançável (fetch lança TypeError): para e re-tenta tudo depois.
        if (!navigator.onLine || e?.name === 'TypeError') break
        // Erro HTTP específico DESTE item (ex.: FK de curso ainda não sincronizado): não bloqueia
        // a fila — mantém o item para a próxima rodada e segue, deixando os independentes passarem.
        console.warn('outbox: item rejeitado, pulando para não travar a fila', item.entity, item.op, e?.message)
        continue
      }
    }
  } finally {
    flushing = false
  }
}

// Mapa entidade:op → rota do Worker (§5).
const OUTBOX_ROUTES = {
  'note:upsert': '/notes',
  'course:upsert': '/courses',
  'goal:upsert': '/goals',
  'task:upsert': '/tasks',
  'session:upsert': '/sessions/sync',
  'session:delete': { method: 'DELETE', path: (item) => `/sessions/${item.ref_id}` }
}

// Sincroniza ao reconectar.
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => flushOutbox())
}
