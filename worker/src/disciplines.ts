/**
 * Disciplinas dos programas (FIA, PUCRS) e os arquivos delas no R2.
 *
 * Regra que atravessa o módulo inteiro: NADA aqui cria curso. Uma disciplina só
 * nasce apontando para um curso que já existe (`assertCourse`) e o programa
 * continua sendo o `course` de sempre. O banco é compartilhado por vários
 * dispositivos e por um agente local; se algum deles pudesse "criar o curso que
 * falta", um id errado viraria um programa fantasma na lista de Cursos.
 */
import { userError } from './places'

export interface DisciplinesEnv {
  DB: D1Database
  FILES?: R2Bucket
  /** Ids dos agentes autorizados a atender a fila (vírgula); vazio = todos. */
  PORTAL_AGENTS?: string
}

const nowISO = () => new Date().toISOString()

export const PROFILES = ['fia', 'pucrs'] as const
export type Profile = (typeof PROFILES)[number]
export const isProfile = (p: any): p is Profile => PROFILES.includes(p)

const STATUSES = new Set(['pendente', 'cursando', 'concluida'])

/** Recusa (422) curso inexistente ou arquivado. Nunca cria. */
export async function assertCourse(env: DisciplinesEnv, courseId: string | null | undefined) {
  if (!courseId) throw userError('A disciplina precisa de um curso.', 422)
  const row: any = await env.DB.prepare('SELECT id, archived FROM courses WHERE id = ?').bind(courseId).first()
  if (!row) throw userError('Esse curso não existe no servidor. Nenhum curso é criado automaticamente — escolha um curso que já existe.', 422)
  if (row.archived) throw userError('Esse curso está arquivado.', 422)
}

// ---------------------------------------------------------------- mapa perfil → curso

/**
 * Qual curso EXISTENTE representa cada perfil do portal. Mora na tabela
 * `settings` do D1 (chave `portal_course:<perfil>`) porque vale para todos os
 * dispositivos e para todas as máquinas com agente.
 */
export async function getPortalConfig(env: DisciplinesEnv): Promise<Record<Profile, string | null>> {
  const { results } = await env.DB
    .prepare("SELECT key, value FROM settings WHERE key LIKE 'portal_course:%'")
    .all<any>()
  const out: Record<string, string | null> = { fia: null, pucrs: null }
  for (const r of results || []) {
    const p = String(r.key).split(':')[1]
    if (isProfile(p)) out[p] = r.value || null
  }
  return out as Record<Profile, string | null>
}

export async function setPortalConfig(env: DisciplinesEnv, patch: Record<string, string | null>) {
  for (const [p, courseId] of Object.entries(patch || {})) {
    if (!isProfile(p)) continue
    if (courseId) {
      await assertCourse(env, courseId)
      await env.DB.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
        .bind(`portal_course:${p}`, courseId).run()
    } else {
      await env.DB.prepare('DELETE FROM settings WHERE key = ?').bind(`portal_course:${p}`).run()
    }
  }
  return getPortalConfig(env)
}

/** Perfil a que um curso corresponde (ou null). */
export async function profileOfCourse(env: DisciplinesEnv, courseId: string): Promise<Profile | null> {
  const cfg = await getPortalConfig(env)
  for (const p of PROFILES) if (cfg[p] === courseId) return p
  return null
}

// ---------------------------------------------------------------- disciplinas

export async function upsertDiscipline(env: DisciplinesEnv, d: any) {
  if (d?._deleted) return deleteDiscipline(env, d.id)
  if (!d?.id) throw userError('Disciplina sem id.', 422)
  await assertCourse(env, d.course_id)

  const number = d.number === '' || d.number == null ? null : Number(d.number)
  // Sem `portal_key` explícita, deriva do número quando o curso é um dos
  // programas mapeados — é o que liga a disciplina criada à mão no app ao que o
  // agente lê do portal, sem a pessoa precisar saber que a chave existe.
  let portalKey: string | null = d.portal_key || null
  if (!portalKey && number != null && Number.isFinite(number)) {
    const p = await profileOfCourse(env, d.course_id)
    if (p) portalKey = `${p}:${number}`
  }

  await env.DB.prepare(
    `INSERT INTO disciplines (id,course_id,number,title,professor,period,status,portal_key,notion_page_id,notion_url,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET course_id=excluded.course_id, number=excluded.number,
       title=excluded.title, professor=excluded.professor, period=excluded.period,
       status=excluded.status, portal_key=excluded.portal_key,
       notion_page_id=excluded.notion_page_id, notion_url=excluded.notion_url,
       updated_at=excluded.updated_at
     WHERE excluded.updated_at >= disciplines.updated_at`
  ).bind(
    d.id, d.course_id, Number.isFinite(number as number) ? number : null,
    String(d.title || '').trim() || 'Sem nome', d.professor || null, d.period || null,
    STATUSES.has(d.status) ? d.status : 'pendente', portalKey,
    d.notion_page_id || null, d.notion_url || null,
    d.created_at || nowISO(), d.updated_at || nowISO()
  ).run()
  return { ...d, portal_key: portalKey }
}

/**
 * Exclui a disciplina. Os arquivos saem do R2 à mão (a FK derruba o metadado,
 * o bucket não tem FK). Notas, tarefas, sessões e revisão são SOLTAS, não
 * apagadas — a nota de uma disciplina é trabalho da pessoa.
 */
export async function deleteDiscipline(env: DisciplinesEnv, id: string) {
  const { results } = await env.DB.prepare('SELECT id, r2_key FROM files WHERE discipline_id = ?').bind(id).all<any>()
  for (const f of results || []) {
    if (env.FILES && f.r2_key) await env.FILES.delete(f.r2_key).catch(() => {})
  }
  const now = nowISO()
  await env.DB.batch([
    env.DB.prepare('UPDATE notes SET discipline_id = NULL, updated_at = ? WHERE discipline_id = ?').bind(now, id),
    env.DB.prepare('UPDATE tasks SET discipline_id = NULL, updated_at = ? WHERE discipline_id = ?').bind(now, id),
    env.DB.prepare('UPDATE review_items SET discipline_id = NULL, updated_at = ? WHERE discipline_id = ?').bind(now, id),
    env.DB.prepare('UPDATE study_sessions SET discipline_id = NULL WHERE discipline_id = ?').bind(id),
    // Tarefas do portal desta disciplina param junto (na fila: canceladas; rodando: o agente para).
    env.DB.prepare(`UPDATE portal_jobs SET status='cancelada', finished_at=?, updated_at=? WHERE discipline_id=? AND status='fila'`).bind(now, now, id),
    env.DB.prepare(`UPDATE portal_jobs SET cancel_requested=1, updated_at=? WHERE discipline_id=? AND status='rodando'`).bind(now, id),
    env.DB.prepare('DELETE FROM files WHERE discipline_id = ?').bind(id),
    env.DB.prepare('DELETE FROM discipline_lessons WHERE discipline_id = ?').bind(id),
    env.DB.prepare('DELETE FROM disciplines WHERE id = ?').bind(id)
  ])
  return { ok: true }
}

/** Tudo o que o cliente precisa numa ida só (mesmo espírito do /places/bundle). */
export async function bundle(env: DisciplinesEnv) {
  const [ds, ls, fs, cfg] = await Promise.all([
    env.DB.prepare('SELECT * FROM disciplines ORDER BY course_id, number, title').all(),
    env.DB.prepare('SELECT * FROM discipline_lessons ORDER BY discipline_id, position').all(),
    env.DB.prepare('SELECT * FROM files ORDER BY discipline_id, kind, name').all(),
    getPortalConfig(env)
  ])
  return { disciplines: ds.results, lessons: ls.results, files: fs.results, portal: cfg }
}

// ---------------------------------------------------------------- arquivos (R2)

/** Teto por arquivo. O maior PDF do vault tem ~34 MB; o Worker aceita até 100 MB. */
const MAX_FILE_BYTES = 95 * 1024 * 1024

/**
 * Tipos RECUSADOS. O arquivo é servido do MESMO domínio do app: um HTML ou SVG
 * enviado aqui rodaria script com acesso ao token do app. Todo o resto (PDF,
 * legenda, texto, imagem, Office, zip) é servido com `nosniff` e CSP sandbox.
 */
const BLOCKED_TYPES = /^(text\/html|application\/xhtml\+xml|image\/svg\+xml|text\/javascript|application\/(x-)?javascript|application\/ecmascript|text\/xml|application\/xml)/i
const KINDS = new Set(['slides', 'ebook', 'legenda', 'complementar', 'figura', 'outro'])

export const fileKey = (courseId: string, disciplineId: string, id: string) =>
  `files/${courseId}/${disciplineId}/${id}`

export async function putFile(
  env: DisciplinesEnv,
  req: Request,
  { id, disciplineId, name, kind, sha256 }:
  { id: string; disciplineId: string; name: string; kind: string; sha256: string | null }
) {
  if (!env.FILES) throw userError('O armazenamento de arquivos (R2) não está configurado neste Worker (binding FILES).', 501)
  const disc: any = await env.DB.prepare('SELECT id, course_id FROM disciplines WHERE id = ?').bind(disciplineId).first()
  if (!disc) throw userError('A disciplina deste arquivo não existe no servidor.', 422)

  const contentType = (req.headers.get('Content-Type') || 'application/octet-stream').split(';')[0].trim().toLowerCase()
  if (BLOCKED_TYPES.test(contentType)) throw userError('Este tipo de arquivo não pode ser guardado (HTML/SVG/script).', 415)
  const size = Number(req.headers.get('Content-Length') || 0)
  if (!size) throw userError('Arquivo vazio (ou sem Content-Length).', 411)
  if (size > MAX_FILE_BYTES) throw userError('O arquivo passa de 95 MB.', 413)

  // Mesmo conteúdo na mesma disciplina = o mesmo arquivo. Reenviar o vault não
  // duplica nada, e o cliente recebe a linha que já existia.
  if (sha256) {
    const dup: any = await env.DB.prepare('SELECT * FROM files WHERE discipline_id = ? AND sha256 = ?').bind(disciplineId, sha256).first()
    if (dup) {
      await req.body?.cancel().catch(() => {})
      return { ...dup, duplicate: true }
    }
  }

  const key = fileKey(disc.course_id, disciplineId, id)
  await env.FILES.put(key, req.body, {
    httpMetadata: { contentType },
    customMetadata: { name: name.slice(0, 200) }
  })
  const now = nowISO()
  const row = {
    id, course_id: disc.course_id, discipline_id: disciplineId,
    name: name.slice(0, 300) || 'arquivo', kind: KINDS.has(kind) ? kind : 'outro',
    mime: contentType, size, sha256: sha256 || null, r2_key: key,
    created_at: now, updated_at: now
  }
  await env.DB.prepare(
    `INSERT INTO files (id,course_id,discipline_id,name,kind,mime,size,sha256,r2_key,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET name=excluded.name, kind=excluded.kind, mime=excluded.mime,
       size=excluded.size, sha256=excluded.sha256, r2_key=excluded.r2_key, updated_at=excluded.updated_at`
  ).bind(row.id, row.course_id, row.discipline_id, row.name, row.kind, row.mime, row.size,
    row.sha256, row.r2_key, row.created_at, row.updated_at).run()
  return row
}

/** Renomear / trocar o tipo. Os bytes não mudam. */
export async function patchFile(env: DisciplinesEnv, id: string, patch: any) {
  const cur: any = await env.DB.prepare('SELECT * FROM files WHERE id = ?').bind(id).first()
  if (!cur) throw userError('Arquivo não encontrado.', 404)
  const name = patch?.name != null ? String(patch.name).slice(0, 300) || cur.name : cur.name
  const kind = KINDS.has(patch?.kind) ? patch.kind : cur.kind
  const now = nowISO()
  await env.DB.prepare('UPDATE files SET name=?, kind=?, updated_at=? WHERE id=?').bind(name, kind, now, id).run()
  return { ...cur, name, kind, updated_at: now }
}

/**
 * Serve o arquivo com suporte a `Range` (o visualizador de PDF do navegador
 * pede pedaços; sem isso um e-book de 30 MB só abre depois de baixar inteiro).
 */
export async function getFile(env: DisciplinesEnv, req: Request, id: string, download: boolean): Promise<Response> {
  if (!env.FILES) return new Response('Armazenamento de arquivos não configurado.', { status: 501 })
  const row: any = await env.DB.prepare('SELECT * FROM files WHERE id = ?').bind(id).first()
  if (!row) return new Response('Arquivo não encontrado.', { status: 404 })

  const rangeHeader = req.headers.get('Range')
  const obj: any = await env.FILES.get(row.r2_key, rangeHeader ? { range: req.headers } : undefined)
  if (!obj) return new Response('Arquivo não encontrado no armazenamento.', { status: 404 })

  const headers = new Headers()
  headers.set('Content-Type', row.mime || 'application/octet-stream')
  headers.set('Accept-Ranges', 'bytes')
  headers.set('ETag', obj.httpEtag)
  headers.set('Cache-Control', 'private, max-age=86400')
  headers.set('X-Content-Type-Options', 'nosniff')
  // PDF precisa do visualizador embutido do navegador, que a CSP `sandbox`
  // desliga em alguns navegadores; os demais tipos vão isolados.
  if (!/^application\/pdf$/i.test(row.mime)) headers.set('Content-Security-Policy', "sandbox; default-src 'none'")
  const disp = download ? 'attachment' : 'inline'
  headers.set('Content-Disposition', `${disp}; filename*=UTF-8''${encodeURIComponent(row.name)}`)

  let status = 200
  if (rangeHeader && obj.range) {
    const r = obj.range as { offset?: number; length?: number; suffix?: number }
    const size = obj.size as number
    const offset = r.suffix != null ? size - r.suffix : (r.offset ?? 0)
    const length = r.suffix != null ? r.suffix : (r.length ?? size - offset)
    headers.set('Content-Range', `bytes ${offset}-${offset + length - 1}/${size}`)
    headers.set('Content-Length', String(length))
    status = 206
  } else {
    headers.set('Content-Length', String(obj.size))
  }
  return new Response(obj.body, { status, headers })
}

export async function deleteFile(env: DisciplinesEnv, id: string) {
  const row: any = await env.DB.prepare('SELECT r2_key FROM files WHERE id = ?').bind(id).first()
  if (row?.r2_key && env.FILES) await env.FILES.delete(row.r2_key).catch(() => {})
  await env.DB.prepare('DELETE FROM files WHERE id = ?').bind(id).run()
  return { ok: true }
}
