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
  syncTokenCookie()
}

/**
 * Espelha o token num cookie `atlas_token`.
 *
 * O `fetch` daqui manda `Authorization: Bearer`, mas uma TAG `<img>` não manda
 * cabeçalho nenhum — e a foto de um lugar é exatamente isso:
 * `<img src="/api/places/photos/:id">`. Com o `APP_ACCESS_TOKEN` configurado, o
 * Worker respondia 401 a toda foto que não estivesse em blob local, o que fazia
 * as miniaturas sumirem e dava a impressão de que as fotos não sincronizavam —
 * mesmo com os bytes já no R2.
 *
 * O Worker JÁ aceitava este cookie (`authorized()` em worker/src/index.ts); só
 * não havia ninguém do lado do cliente para escrevê-lo.
 *
 * Não é chave de terceiros (§2): é o token de acesso ao PRÓPRIO app, o mesmo
 * que já vive no localStorage deste dispositivo. `SameSite=Lax` impede que ele
 * viaje em requisição disparada por outro site; `Secure` entra em HTTPS (em
 * `localhost` o navegador rejeitaria o cookie com `Secure`).
 */
export function syncTokenCookie() {
  if (typeof document === 'undefined') return
  const token = getAppToken()
  const secure = location.protocol === 'https:' ? '; Secure' : ''
  if (!token) {
    document.cookie = `${TOKEN_KEY}=; Path=/; Max-Age=0; SameSite=Lax${secure}`
    return
  }
  // 1 ano: o token é fixo e renová-lo a cada boot mantém o cookie vivo enquanto
  // o app for aberto de vez em quando.
  document.cookie =
    `${TOKEN_KEY}=${encodeURIComponent(token)}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`
}

// Escreve o cookie já na carga do módulo: a primeira tela pode pedir fotos antes
// de qualquer chamada de API acontecer.
syncTokenCookie()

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
    const e = new Error(`${res.status} ${detail}`.trim())
    // O status vai junto: o outbox precisa distinguir "servidor recusou ESTE
    // registro" (fica travado, tem de aparecer na tela) de "rede caiu" (tenta depois).
    e.status = res.status
    e.detail = detail
    throw e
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
  getReviewItems: () => req('/review-items'),
  // Só a janela recente: a meta diária e o streak precisam de meses, não de anos.
  getReviewLogs: (since) => req('/review-logs' + (since ? `?since=${since}` : '')),

  // ---- IA (loading prolongado é esperado aqui; chave = secret do Worker) ----
  // `provider` é a preferência local do app (toggle em Configurações); o Worker despacha.
  enrich: async ({ text, course_id, images }) => {
    const provider = await getSetting('ai_provider', 'gemini')
    return req('/ai/enrich', { method: 'POST', body: { text, course_id, images, provider } })
  },
  // Só as tags de um texto (barato) — backfill de notas antigas e fallback do enrich.
  tags: async (text) => {
    const provider = await getSetting('ai_provider', 'gemini')
    return req('/ai/tags', { method: 'POST', body: { text, provider } })
  },
  // Questões objetivas + flashcards de UMA nota (chamada mais cara: chunk único,
  // resposta em JSON). Falha aqui é visível — quem chama precisa poder repetir.
  reviewItems: async ({ text, title }) => {
    const provider = await getSetting('ai_provider', 'gemini')
    return req('/ai/review-items', { method: 'POST', body: { text, title, provider } })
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

  // ---- Lugares (MyPlaces) ----
  // Um pacote só, e não seis chamadas: as tabelas são pequenas (centenas de
  // linhas) e o custo aqui é o número de idas ao servidor, não o tamanho.
  getPlacesBundle: () => req('/places/bundle'),

  // Geocodificação pelo Worker (Nominatim/OSM). Vai pelo servidor porque a
  // política de uso do Nominatim exige um User-Agent identificável, que o
  // navegador não deixa definir — e porque assim o resultado fica cacheado no
  // D1 para todos os dispositivos, não só para este navegador.
  geocode: (address) => req(`/places/geocode?q=${encodeURIComponent(address)}`),

  // O caminho inverso, para quando o pino é marcado à mão no mapa: o endereço
  // sai da coordenada em vez de ser digitado.
  reverseGeocode: (lat, lng) => req(`/places/reverse?lat=${lat}&lng=${lng}`),

  // Busca no Google Places, proxiada. A chave é Worker Secret: no app nativo ela
  // ia dentro do bundle do APK, o que é exatamente o que a §2 proíbe.
  searchGooglePlaces: (query, near) => {
    const params = new URLSearchParams({ q: query })
    if (near) params.set('near', `${near.latitude},${near.longitude}`)
    return req(`/places/google-search?${params}`)
  },

  // ---- Fotos dos lugares (R2) ----
  // Sobe os BYTES crus com o content-type no cabeçalho. Não passa pelo outbox de
  // propósito: a fila é de payloads JSON, e serializar megabytes de imagem em
  // base64 dentro dela inflaria o IndexedDB em ~33% e faria cada flush arrastar
  // a foto inteira de novo a cada tentativa.
  uploadPlacePhoto: async (row, blob) => {
    const headers = { 'Content-Type': row.content_type || 'application/octet-stream' }
    const token = getAppToken()
    if (token) headers['Authorization'] = `Bearer ${token}`
    const params = new URLSearchParams({ place_id: row.place_id })
    if (row.visit_id) params.set('visit_id', row.visit_id)
    const res = await fetch(`${BASE}/places/photos/${row.id}?${params}`, {
      method: 'PUT',
      headers,
      body: blob
    })
    if (!res.ok) {
      let detail = ''
      try { detail = (await res.json()).error || '' } catch {}
      if (res.status === 401) signalAuth(true)
      const e = new Error(`${res.status} ${detail}`.trim())
      e.status = res.status
      e.detail = detail
      throw e
    }
    return res.json()
  },

  // ---- Disciplinas (programas FIA / PUCRS) ----
  getDisciplinesBundle: () => req('/disciplines/bundle'),

  /**
   * Sobe um arquivo de disciplina direto para o R2 (bytes crus, fora do outbox —
   * mesmo motivo das fotos). `sha256` deixa o Worker reconhecer o mesmo arquivo
   * reenviado e devolver a linha que já existe em vez de duplicar.
   */
  uploadFile: async ({ id, discipline_id, name, kind, sha256, blob }) => {
    const headers = { 'Content-Type': blob.type || 'application/octet-stream' }
    const token = getAppToken()
    if (token) headers['Authorization'] = `Bearer ${token}`
    const params = new URLSearchParams({ discipline_id, name, kind: kind || 'outro' })
    if (sha256) params.set('sha256', sha256)
    const res = await fetch(`${BASE}/files/${id}?${params}`, { method: 'PUT', headers, body: blob })
    if (!res.ok) {
      let detail = ''
      try { detail = (await res.json()).error || '' } catch {}
      if (res.status === 401) signalAuth(true)
      const e = new Error(`${res.status} ${detail}`.trim())
      e.status = res.status
      e.detail = detail
      throw e
    }
    return res.json()
  },
  patchFile: (id, patch) => req(`/files/${id}`, { method: 'PATCH', body: patch }),

  // ---- Portal (fila de tarefas para os agentes locais) ----
  // Não passa pelo outbox: um pedido de "registrar aula" é uma ação com
  // resposta imediata (fila, rodando, falhou), não um dado a sincronizar depois.
  portal: {
    jobs: (discipline_id) => req('/portal/jobs' + (discipline_id ? `?discipline_id=${encodeURIComponent(discipline_id)}` : '')),
    createJob: (job) => req('/portal/jobs', { method: 'POST', body: job }),
    cancelJob: (id) => req(`/portal/jobs/${id}/cancel`, { method: 'POST', body: {} }),
    /** `run_after` ISO no futuro reagenda; vazio = "rodar agora" (fim da fila). */
    rescheduleJob: (id, run_after) => req(`/portal/jobs/${id}`, { method: 'PATCH', body: { run_after: run_after || null } }),
    /** Plano espaçado do "registrar tempo": `{ items:[{discipline_id, aula, aula_titulo, run_after}], options, label }`. */
    createPlan: (plan) => req('/portal/plans', { method: 'POST', body: plan }),
    cancelPlan: (planId) => req(`/portal/plans/${planId}`, { method: 'DELETE' }),
    overview: () => req('/portal/overview'),
    clearFinished: () => req('/portal/jobs', { method: 'DELETE' }),
    forgetAgent: (id) => req(`/portal/agents/${id}`, { method: 'DELETE' }),
    getConfig: () => req('/portal/config'),
    setConfig: (patch) => req('/portal/config', { method: 'POST', body: patch })
  },

  // ---- Stats agregados (o Worker recomputa sobre o D1) ----
  stats: () => req('/stats')
}

/**
 * Outbox: fila de mutações a reenviar (last-write-wins por `updated_at`).
 *
 * Cada linha guarda também o resultado da última tentativa (`attempts`,
 * `last_error`, `last_status`). Sem isso, um registro que o servidor RECUSA —
 * FK de um curso que não existe lá, tabela de migração não aplicada — fica na
 * fila para sempre e o contador de "alterações pendentes" trava num número que
 * nenhum botão de reenviar resolve, sem dizer por quê. Agora o motivo fica
 * gravado e aparece em Configurações.
 */

/**
 * Operações em que uma pendência nova TORNA A ANTERIOR LIXO: o payload é a linha
 * inteira e o servidor resolve por last-write-wins, então guardar as duas só
 * infla a fila. É o que fazia o autosave da nota (a cada 3 s) virar dezenas de
 * pendências do mesmo registro.
 *
 * `review_item:bulk` e `review_log:insert` ficam de fora de propósito: o `ref_id`
 * deles é só o primeiro id do lote, não a identidade do conteúdo — coalescer ali
 * apagaria respostas já dadas.
 */
const COALESCE = new Set([
  'note:upsert', 'course:upsert', 'goal:upsert', 'task:upsert',
  'session:upsert', 'review_item:upsert',
  'place:upsert', 'place_visit:upsert', 'place_photo:upsert',
  'place_list:upsert', 'place_category:upsert', 'place_subtype:upsert',
  'discipline:upsert'
])

export async function enqueue(entity, op, payload, ref_id) {
  if (ref_id && COALESCE.has(`${entity}:${op}`)) {
    const previous = await db.outbox.where('ref_id').equals(ref_id).toArray()
    const doomed = previous.filter((o) => o.entity === entity && o.op === op).map((o) => o.seq)
    if (doomed.length) await db.outbox.bulkDelete(doomed)
  }
  await db.outbox.add({
    entity, op, payload, ref_id,
    created_at: new Date().toISOString(),
    attempts: 0, last_error: null, last_status: null, last_attempt_at: null
  })
}

/**
 * Uma pendência está TRAVADA (não é só azar de rede) quando o servidor a recusou
 * por mérito — 4xx: FK ausente, migração não aplicada, token inválido — ou quando
 * insiste em falhar por 5xx três vezes seguidas.
 *
 * A distinção importa porque o Vite em dev (e um 5xx passageiro em produção)
 * responde 500 quando o Worker está fora do ar: sem ela, ficar com o Worker
 * desligado marcaria a fila inteira como "travada" e o alarme perderia o sentido.
 */
export function isBlocked(row) {
  const attempts = row?.attempts || 0
  if (!attempts) return false
  const s = row.last_status ?? row.status ?? 0
  return (s >= 400 && s < 500 && s !== 429) || attempts >= 3
}

let flushing = false

/**
 * Empurra a fila. Devolve um resumo (`{ sent, stuck, pending, offline, skipped }`)
 * para a UI poder dizer a verdade — "reenviado" quando nada subiu era metade do
 * problema.
 */
export async function flushOutbox() {
  if (flushing) return { skipped: true, sent: 0, stuck: 0, pending: await db.outbox.count() }
  if (!navigator.onLine) return { offline: true, sent: 0, stuck: 0, pending: await db.outbox.count() }
  flushing = true
  let sent = 0, stuck = 0, offline = false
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
        sent++
      } catch (e) {
        // Rede caiu / servidor inalcançável (fetch lança TypeError, sem status):
        // para e re-tenta tudo depois, sem marcar ninguém como recusado.
        if (!navigator.onLine || e?.name === 'TypeError' || !e?.status) { offline = true; break }
        const next = {
          attempts: (item.attempts || 0) + 1,
          last_error: e.detail || e.message || 'Erro desconhecido',
          last_status: e.status,
          last_attempt_at: new Date().toISOString()
        }
        await db.outbox.update(item.seq, next)
        if (isBlocked(next)) stuck++
        // 429 = rate limit: insistir com os outros só piora. Para e volta depois.
        if (e.status === 429) { offline = true; break }
        // Erro DESTE registro: não bloqueia a fila — fica guardado COM O MOTIVO
        // e os independentes seguem passando.
        console.warn('outbox: registro recusado pelo servidor', item.entity, item.op, e?.message)
      }
    }
  } finally {
    flushing = false
  }
  return { sent, stuck, offline, pending: await db.outbox.count() }
}

/** Rótulo humano de uma pendência (usado na lista de Configurações). */
const ENTITY_LABEL = {
  note: 'Nota', course: 'Curso', goal: 'Meta', task: 'Tarefa',
  session: 'Sessão', review_item: 'Revisão', review_log: 'Resposta',
  place: 'Lugar', place_visit: 'Visita', place_photo: 'Foto',
  place_list: 'Lista', place_category: 'Categoria', place_subtype: 'Subtipo',
  place_achievement: 'Conquista',
  discipline: 'Disciplina', file: 'Arquivo'
}

/**
 * Fotografia da fila para a tela: o que está esperando e, principalmente, o que
 * o servidor RECUSOU e por quê. É a resposta para "diz que tem 6 pendentes e o
 * botão de reenviar não muda o número".
 */
export async function outboxSnapshot(limit = 60) {
  const rows = await db.outbox.orderBy('seq').limit(limit).toArray()
  return rows.map((r) => {
    const p = r.payload || {}
    const lote = Array.isArray(p.items) ? p.items.length : Array.isArray(p.logs) ? p.logs.length : 0
    const title = p.title || p.name || p.front || (lote ? `${lote} registros` : r.ref_id || '')
    return {
      seq: r.seq,
      entity: r.entity,
      op: r.op,
      label: ENTITY_LABEL[r.entity] || r.entity,
      title: String(title).slice(0, 90),
      deleted: !!p._deleted,
      attempts: r.attempts || 0,
      status: r.last_status || null,
      error: r.last_error || null,
      blocked: isBlocked(r),
      created_at: r.created_at
    }
  })
}

/**
 * Descarta pendências (por `seq`). NÃO apaga nada do banco local: só desiste de
 * reenviar aquele registro — o dado continua aqui e volta para a fila no próximo
 * "Reenviar tudo ao servidor".
 */
export async function discardOutbox(seqs) {
  const list = Array.isArray(seqs) ? seqs : [seqs]
  await db.outbox.bulkDelete(list)
  return list.length
}

/** Descarta só o que está travado de verdade (ver `isBlocked`). */
export async function discardStuckOutbox() {
  const rows = await db.outbox.filter((r) => isBlocked(r)).toArray()
  if (!rows.length) return 0
  await db.outbox.bulkDelete(rows.map((r) => r.seq))
  return rows.length
}

// Mapa entidade:op → rota do Worker (§5).
const OUTBOX_ROUTES = {
  'note:upsert': '/notes',
  'course:upsert': '/courses',
  'goal:upsert': '/goals',
  'task:upsert': '/tasks',
  'review_item:upsert': '/review-items',
  'review_item:bulk': '/review-items',   // lote gerado por IA numa nota só
  'review_log:insert': '/review-logs',
  'place:upsert': '/places',
  'place_visit:upsert': '/places/visits',
  'place_photo:upsert': '/places/photos/meta',
  'place_list:upsert': '/places/lists',
  'place_category:upsert': '/places/categories',
  'place_subtype:upsert': '/places/subtypes',
  'place_achievement:upsert': '/places/achievements',
  'discipline:upsert': '/disciplines',
  'file:delete': { method: 'DELETE', path: (item) => `/files/${item.ref_id}` },
  'session:upsert': '/sessions/sync',
  'session:delete': { method: 'DELETE', path: (item) => `/sessions/${item.ref_id}` }
}

/** URL de um arquivo no R2. O cookie `atlas_token` cobre `<iframe>` e `<a>`. */
export const fileUrl = (id, { download = false } = {}) =>
  `${BASE}/files/${id}${download ? '?download=1' : ''}`

// Sincroniza ao reconectar.
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => flushOutbox())
}
