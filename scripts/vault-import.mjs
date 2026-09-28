/**
 * Importa o cofre do `pos` (pos/vault/{fia,pucrs}/NN - Nome/) para o Atlas:
 *   1. cria/atualiza a disciplina dentro do curso do perfil (NUNCA cria curso);
 *   2. sobe materiais/*.pdf e legendas/*.vtt para o R2 (idempotente por sha256);
 *   3. liga as notas existentes à disciplina pelo título.
 *
 * Uso (na raiz do atlas-estudos):
 *   ATLAS_URL=https://…workers.dev ATLAS_TOKEN=<APP_ACCESS_TOKEN> \
 *     node scripts/vault-import.mjs [--vault ../pos/vault] [--dry]
 *
 * O mapeamento perfil→curso vem de /api/portal/config (defina em
 * Configurações → Portal, no app, antes de rodar). Nenhum curso é criado aqui.
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'

const BASE = 'https://atlas-estudos.alexbteixeira1999.workers.dev'
const TOKEN = 'Mariana2305'
const DRY = process.argv.includes('--dry')
const vaultArg = argValue('--vault') || '../pos/vault'
const VAULT = resolve(process.cwd(), vaultArg) // resolve respeita caminho absoluto

if (!BASE || !TOKEN) fail('Defina ATLAS_URL e ATLAS_TOKEN (o APP_ACCESS_TOKEN do Worker).')
if (!existsSync(VAULT)) fail(`Vault não encontrado: ${VAULT}`)

const MIME = { pdf: 'application/pdf', vtt: 'text/vtt', srt: 'text/plain', txt: 'text/plain', md: 'text/markdown', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' }
const uuid = () => crypto.randomUUID()
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

async function api(path, { method = 'GET', body, raw, headers } = {}) {
  const h = { Authorization: `Bearer ${TOKEN}`, ...(headers || {}) }
  if (body) h['Content-Type'] = 'application/json'
  const res = await fetch(BASE + '/api' + path, { method, headers: h, body: raw || (body ? JSON.stringify(body) : undefined) })
  if (!res.ok) throw new Error(`${res.status} ${await res.text().catch(() => '')}`)
  return res.status === 204 ? null : res.json()
}

function guessKind(name, size) {
  const low = name.toLowerCase()
  if (low.endsWith('.vtt') || low.endsWith('.srt')) return 'legenda'
  if (/\.(png|jpe?g|webp|gif)$/.test(low)) return 'figura'
  if (low.includes('ebook') || low.includes('e-book')) return 'ebook'
  if (low.includes('slide') || low.includes('apoio') || /^material\s*\d/.test(low)) return 'slides'
  if (low.endsWith('.pdf') && size > 12e6) return 'ebook'
  if (low.endsWith('.pdf')) return 'complementar'
  return 'outro'
}

/** Título limpo: frontmatter `titulo` do .md da disciplina; senão, nome da pasta. */
function cleanTitle(dir, folder) {
  const m = folder.match(/^(\d+)\s*-\s*(.+)$/)
  const number = m ? Number(m[1]) : null
  let title = m ? m[2] : folder
  const md = join(dir, `${folder}.md`)
  if (existsSync(md)) {
    const fm = readFileSync(md, 'utf-8').match(/titulo:\s*"?([^"\n]+)"?/i)
    if (fm) title = fm[1].trim()
  }
  return { number, title }
}

async function main() {
  const config = await api('/portal/config')
  const bundle = await api('/disciplines/bundle')
  const notes = await api('/notes')
  // Itens de revisão por nota: ao ligar a nota a uma disciplina, as questões e
  // flashcards daquela nota herdam a mesma disciplina (o mesmo que a tela faz).
  const reviewItems = await api('/review-items').catch(() => [])
  const itemsByNote = new Map()
  for (const it of reviewItems) {
    if (!it.note_id) continue
    if (!itemsByNote.has(it.note_id)) itemsByNote.set(it.note_id, [])
    itemsByNote.get(it.note_id).push(it)
  }
  const discByKey = new Map(bundle.disciplines.filter((d) => d.portal_key).map((d) => [d.portal_key, d]))
  const shaByDisc = new Map()
  for (const f of bundle.files) {
    if (!f.sha256) continue
    if (!shaByDisc.has(f.discipline_id)) shaByDisc.set(f.discipline_id, new Set())
    shaByDisc.get(f.discipline_id).add(f.sha256)
  }

  let created = 0, filesUp = 0, filesDup = 0, notesLinked = 0, itemsLinked = 0
  for (const profile of ['fia', 'pucrs']) {
    const courseId = config[profile]
    const dir = join(VAULT, profile)
    if (!existsSync(dir)) continue
    if (!courseId) { console.log(`! perfil "${profile}" sem curso mapeado (Configurações → Portal) — pulado`); continue }

    for (const folder of readdirSync(dir)) {
      const dpath = join(dir, folder)
      if (!statSync(dpath).isDirectory()) continue
      const { number, title } = cleanTitle(dir, folder)
      if (number == null) continue
      const key = `${profile}:${number}`

      let disc = discByKey.get(key)
      const now = new Date().toISOString()
      if (!disc) {
        disc = { id: uuid(), course_id: courseId, number, title, portal_key: key, created_at: now, updated_at: now }
        console.log(`+ disciplina ${key} — ${title}`)
        if (!DRY) disc = await api('/disciplines', { method: 'POST', body: disc })
        discByKey.set(key, disc)
        created++
      }

      // arquivos
      for (const sub of ['materiais', 'legendas']) {
        const sdir = join(dpath, sub)
        if (!existsSync(sdir)) continue
        for (const fname of readdirSync(sdir)) {
          const fpath = join(sdir, fname)
          if (!statSync(fpath).isFile()) continue
          const buf = readFileSync(fpath)
          const sha = createHash('sha256').update(buf).digest('hex')
          if (shaByDisc.get(disc.id)?.has(sha)) { filesDup++; continue }
          const ext = (fname.split('.').pop() || '').toLowerCase()
          const kind = guessKind(fname, buf.length)
          console.log(`  ↑ ${key} ${kind} ${fname} (${(buf.length / 1e6).toFixed(1)} MB)`)
          if (!DRY) {
            const q = new URLSearchParams({ discipline_id: disc.id, name: fname, kind, sha256: sha })
            await api(`/files/${uuid()}?${q}`, { method: 'PUT', raw: buf, headers: { 'Content-Type': MIME[ext] || 'application/octet-stream' } })
          }
          filesUp++
        }
      }

      // notas: liga por título normalizado ("NN - Nome", nome da pasta ou título limpo)
      const targets = new Set([norm(folder), norm(`${number} ${title}`), norm(title)])
      for (const n of notes) {
        if (n.discipline_id || n.course_id !== courseId) continue
        if (targets.has(norm(n.title))) {
          console.log(`  ~ nota "${n.title}" → ${key}`)
          if (!DRY) await api('/notes', { method: 'POST', body: { ...n, discipline_id: disc.id, updated_at: new Date().toISOString() } })
          notesLinked++
          // As questões/flashcards da nota herdam a disciplina (bump em updated_at
          // para o last-write-wins do Worker aceitar).
          const its = (itemsByNote.get(n.id) || []).filter((it) => it.discipline_id !== disc.id)
          if (its.length) {
            const stamped = its.map((it) => ({ ...it, discipline_id: disc.id, updated_at: new Date().toISOString() }))
            if (!DRY) for (let i = 0; i < stamped.length; i += 50) await api('/review-items', { method: 'POST', body: { items: stamped.slice(i, i + 50) } })
            itemsLinked += its.length
          }
        }
      }
    }
  }
  console.log(`\n${DRY ? '[DRY] ' : ''}disciplinas: +${created} · arquivos: ↑${filesUp} (${filesDup} já existiam) · notas ligadas: ${notesLinked} · itens de revisão ligados: ${itemsLinked}`)
}

function argValue(flag) { const i = process.argv.indexOf(flag); return i >= 0 ? process.argv[i + 1] : null }
function fail(m) { console.error('erro: ' + m); process.exit(1) }
main().catch((e) => fail(e.message))
