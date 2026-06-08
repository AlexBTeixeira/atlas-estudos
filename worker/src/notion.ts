/**
 * Notion — porte fiel de notion_service.py (ESPEC §4.3). Parser Markdown→blocos:
 * headings (+divider auto), imagens externas/base64 (upload via File Upload API),
 * tabelas, listas (bullet importante = blue_background), citações (gray_background),
 * callouts ⚠️/💡/📌 (yellow_background + ícone), código (mapa de linguagem),
 * formatação inline (**bold** *itálico* `code` __underline__ [texto](url)).
 * Limite de 100 blocos por requisição.
 */
const BASE = 'https://api.notion.com/v1'

function headers(env: any, json = true): Record<string, string> {
  const h: Record<string, string> = {
    Authorization: `Bearer ${env.NOTION_API_KEY}`,
    'Notion-Version': env.NOTION_VERSION || '2022-06-28'
  }
  if (json) h['Content-Type'] = 'application/json'
  return h
}

const LANGUAGE_MAP: Record<string, string> = {
  py: 'python', js: 'javascript', ts: 'typescript', cpp: 'c++', csharp: 'c#', cs: 'c#',
  fsharp: 'f#', fs: 'f#', sh: 'shell', yml: 'yaml', rb: 'ruby', dockerfile: 'docker',
  text: 'plain text', txt: 'plain text', plaintext: 'plain text', vb: 'visual basic',
  vbnet: 'vb.net', asm: 'webassembly', wasm: 'webassembly', objc: 'objective-c'
}
const VALID_LANGUAGES = new Set([
  'abap','arduino','bash','basic','c','clojure','coffeescript','c++','c#','css','dart','diff',
  'docker','elixir','elm','erlang','flow','fortran','f#','gherkin','glsl','go','graphql','groovy',
  'haskell','html','java','javascript','json','julia','kotlin','latex','less','lisp','livescript',
  'lua','makefile','markdown','markup','matlab','mermaid','nix','objective-c','ocaml','pascal',
  'perl','php','plain text','powershell','prolog','protobuf','python','r','reason','ruby','rust',
  'sass','scala','scheme','scss','shell','sql','swift','typescript','vb.net','verilog','vhdl',
  'visual basic','webassembly','xml','yaml'
])
function mapLanguage(lang: string): string {
  const l = (lang || '').toLowerCase().trim()
  if (LANGUAGE_MAP[l]) return LANGUAGE_MAP[l]
  if (VALID_LANGUAGES.has(l)) return l
  return 'plain text'
}

type Ann = Partial<{ bold: boolean; italic: boolean; underline: boolean; code: boolean; strikethrough: boolean }>
function richText(content: string, ann: Ann = {}) {
  return [{
    type: 'text', text: { content },
    annotations: {
      bold: !!ann.bold, italic: !!ann.italic, strikethrough: !!ann.strikethrough,
      underline: !!ann.underline, code: !!ann.code, color: 'default'
    }
  }]
}

const INLINE_PATTERNS: [RegExp, string][] = [
  [/\[(.+?)\]\((.+?)\)/, 'link'],
  [/\*\*(.+?)\*\*/, 'bold'],
  [/\*(.+?)\*/, 'italic'],
  [/`(.+?)`/, 'code'],
  [/__(.+?)__/, 'underline']
]
function parseInline(text: string): any[] {
  const rich: any[] = []
  let pos = 0
  while (pos < text.length) {
    let best: RegExpMatchArray | null = null
    let bestType = ''
    for (const [re, type] of INLINE_PATTERNS) {
      const m = text.slice(pos).match(re)
      if (m && m.index !== undefined && (best === null || m.index < (best.index as number))) {
        best = m; bestType = type
      }
    }
    if (best && best.index !== undefined) {
      if (best.index > 0) {
        const plain = text.slice(pos, pos + best.index)
        if (plain) rich.push(...richText(plain))
      }
      if (bestType === 'link') {
        rich.push({
          type: 'text',
          text: { content: best[1], link: { url: best[2] } },
          annotations: { bold: false, italic: false, strikethrough: false, underline: false, code: false, color: 'default' }
        })
      } else {
        rich.push(...richText(best[1], { [bestType]: true } as Ann))
      }
      pos += best.index + best[0].length
    } else {
      const rest = text.slice(pos)
      if (rest) rich.push(...richText(rest))
      break
    }
  }
  return rich.length ? rich : richText(text)
}

/** Divide uma linha de tabela Markdown em células, preservando vazias internas (sem desalinhar colunas). */
function splitTableRow(line: string): string[] {
  let s = line.trim()
  if (s.startsWith('|')) s = s.slice(1)
  if (s.endsWith('|')) s = s.slice(0, -1)
  return s.split('|').map((c) => c.trim())
}

const SPECIAL = /^(#|-|\*|>|```|!\[|⚠️|💡|📌|\d+\.\s)/
function isSpecial(line: string): boolean {
  const l = line.trim()
  return SPECIAL.test(l) || l.includes('|')
}

// Cache de uploads por prefixo do base64 (como no original).
const uploadCache = new Map<string, string>()

async function uploadBase64Image(env: any, dataUrl: string, description = 'imagem'): Promise<string> {
  const cacheKey = dataUrl.slice(0, 100)
  if (uploadCache.has(cacheKey)) return uploadCache.get(cacheKey)!

  let contentType = 'image/png', ext = 'png', encoded = dataUrl
  if (dataUrl.startsWith('data:')) {
    const [header, b64] = dataUrl.split(',', 2)
    contentType = header.split(':')[1].split(';')[0]
    ext = contentType.split('/')[1]
    encoded = b64
  }
  const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))
  const filename = `${description.replace(/\s/g, '_').slice(0, 30)}.${ext}`

  // 1) cria o file upload object
  const createRes = await fetch(`${BASE}/file_uploads`, { method: 'POST', headers: headers(env), body: '{}' })
  if (!createRes.ok) throw new Error(`file_uploads: ${await createRes.text()}`)
  const uploadId = ((await createRes.json()) as any).id

  // 2) envia o conteúdo (multipart)
  const form = new FormData()
  form.append('file', new Blob([bytes], { type: contentType }), filename)
  const sendRes = await fetch(`${BASE}/file_uploads/${uploadId}/send`, { method: 'POST', headers: headers(env, false), body: form })
  if (!sendRes.ok) throw new Error(`file_uploads/send: ${await sendRes.text()}`)

  uploadCache.set(cacheKey, uploadId)
  return uploadId
}

export async function parseMarkdownToBlocks(env: any, content: string): Promise<any[]> {
  const blocks: any[] = []
  const lines = (content || '').split('\n')
  let i = 0
  let last: string | null = null
  const dividerBeforeHeading = () => {
    if (blocks.length && !['heading_1', 'heading_2', 'heading_3'].includes(last as string)) {
      blocks.push({ object: 'block', type: 'divider', divider: {} })
    }
  }

  while (i < lines.length) {
    const line = lines[i].trim()
    if (!line) { i++; continue }

    const headingMatch = line.match(/^(#{1,6})\s+(.+)$/)
    if (headingMatch) {
      dividerBeforeHeading()
      // Notion só tem heading_1/2/3 — níveis mais profundos (#### etc.) caem em heading_3
      // em vez de vazarem como texto literal "#### Título".
      const level = Math.min(headingMatch[1].length, 3)
      const type = `heading_${level}`
      const t = headingMatch[2].trim()
      if (t) { blocks.push({ object: 'block', type, [type]: { rich_text: parseInline(t), color: 'default', is_toggleable: false } }); last = type }
    } else if (line.startsWith('![')) {
      const m = line.match(/!\[(.*?)\]\((.+?)\)/)
      if (m) {
        const [, alt, url] = m
        if (url.startsWith('data:image')) {
          try {
            const uploadId = await uploadBase64Image(env, url, alt)
            blocks.push({ object: 'block', type: 'image', image: { type: 'file_upload', file_upload: { id: uploadId }, caption: alt ? richText(alt) : [] } })
          } catch (e: any) {
            blocks.push({ object: 'block', type: 'paragraph', paragraph: { rich_text: richText(`[Imagem: ${alt}] (erro ao fazer upload: ${e.message})`) } })
          }
        } else if (/^https?:\/\//i.test(url)) {
          blocks.push({ object: 'block', type: 'image', image: { type: 'external', external: { url }, caption: alt ? richText(alt) : [] } })
        } else {
          // URL inválida para o Notion (ex.: placeholder {{IMG_id}} não resolvido, blob:, caminho relativo).
          // Em vez de mandar uma external url inválida (→ 400 "Invalid image url"), cai num texto.
          blocks.push({ object: 'block', type: 'paragraph', paragraph: { rich_text: richText(`[Imagem indisponível${alt ? `: ${alt}` : ''}]`) } })
        }
        last = 'image'
      }
    } else if (line.includes('|') && i + 1 < lines.length && lines[i + 1].includes('---')) {
      const rows: string[][] = []
      rows.push(splitTableRow(line))
      i += 2 // pula a linha separadora |---|---|
      while (i < lines.length && lines[i].includes('|')) {
        const cells = splitTableRow(lines[i])
        if (cells.length) rows.push(cells)
        i++
      }
      i--
      if (rows.length) {
        const width = rows[0].length // Notion exige que toda linha tenha exatamente table_width células
        const table: any = { object: 'block', type: 'table', table: { table_width: width, has_column_header: true, has_row_header: false, children: [] } }
        for (const row of rows) {
          const cells = row.slice(0, width).map((c) => parseInline(c))
          while (cells.length < width) cells.push(richText(''))
          table.table.children.push({ type: 'table_row', table_row: { cells } })
        }
        blocks.push(table)
        last = 'table'
      }
    } else if (line.startsWith('- ') || line.startsWith('* ')) {
      const t = line.slice(2)
      const important = t && (/[A-ZÁÉÍÓÚÂÊÔÃÕÇ]/.test(t[0]) || ['✅', '⭐', '💡', '🔑'].some((e) => t.includes(e)))
      blocks.push({ object: 'block', type: 'bulleted_list_item', bulleted_list_item: { rich_text: parseInline(t), color: important ? 'blue_background' : 'default' } })
      last = 'bulleted_list_item'
    } else if (/^\d+\.\s/.test(line)) {
      const t = line.replace(/^\d+\.\s/, '')
      blocks.push({ object: 'block', type: 'numbered_list_item', numbered_list_item: { rich_text: parseInline(t), color: 'default' } })
      last = 'numbered_list_item'
    } else if (line.startsWith('> ')) {
      blocks.push({ object: 'block', type: 'quote', quote: { rich_text: parseInline(line.slice(2)), color: 'gray_background' } })
      last = 'quote'
    } else if (line.startsWith('⚠️') || line.startsWith('💡') || line.startsWith('📌')) {
      const emoji = line.slice(0, 2).trim() || line[0]
      const t = line.slice(emoji.length).trim()
      blocks.push({ object: 'block', type: 'callout', callout: { rich_text: parseInline(t), icon: { type: 'emoji', emoji }, color: 'yellow_background' } })
      last = 'callout'
    } else if (line.startsWith('```')) {
      const language = mapLanguage(line.slice(3).trim() || 'plain text')
      const code: string[] = []
      i++
      while (i < lines.length && !lines[i].trim().startsWith('```')) { code.push(lines[i]); i++ }
      blocks.push({ object: 'block', type: 'code', code: { rich_text: richText(code.join('\n')), language, caption: [] } })
      last = 'code'
    } else {
      const para = [line]
      i++
      while (i < lines.length && lines[i].trim() && !isSpecial(lines[i])) { para.push(lines[i].trim()); i++ }
      i--
      const text = para.join(' ')
      if (text) { blocks.push({ object: 'block', type: 'paragraph', paragraph: { rich_text: parseInline(text), color: 'default' } }); last = 'paragraph' }
    }
    i++
  }
  return blocks
}

function formatId(id: string): { kind: 'database_id' | 'page_id'; id: string } {
  const clean = id.replace('page_', '').replace('database_', '').replace(/-/g, '')
  if (clean.length === 32) {
    const formatted = `${clean.slice(0, 8)}-${clean.slice(8, 12)}-${clean.slice(12, 16)}-${clean.slice(16, 20)}-${clean.slice(20)}`
    return { kind: 'database_id', id: formatted }
  }
  return { kind: 'page_id', id: id.replace('page_', '') }
}

// ---------- Endpoints ----------
export async function searchPages(env: any) {
  const res = await fetch(`${BASE}/search`, {
    method: 'POST', headers: headers(env),
    body: JSON.stringify({ filter: { value: 'database', property: 'object' }, page_size: 100 })
  })
  if (!res.ok) throw new Error(await res.text())
  const data: any = await res.json()
  const parentIds = new Set<string>()
  for (const db of data.results || []) {
    if (db.parent?.type === 'page_id' && db.parent.page_id) parentIds.add(db.parent.page_id)
  }
  const pages: any[] = []
  for (const pageId of parentIds) {
    const pr = await fetch(`${BASE}/pages/${pageId}`, { headers: headers(env) })
    if (!pr.ok) continue
    const page: any = await pr.json()
    pages.push({ id: page.id, title: extractTitle(page), url: page.url || '' })
  }
  return { pages }
}

export async function listDatabases(env: any, pageId: string) {
  // Porte fiel de get_child_databases(): combina dois caminhos e deduplica.
  const databases: any[] = []
  const norm = (s: string) => (s || '').replace(/-/g, '')
  const target = norm(pageId)

  // 1) Blocos filhos da página → captura databases inline (child_database).
  const childRes = await fetch(`${BASE}/blocks/${pageId}/children?page_size=100`, { headers: headers(env) })
  if (childRes.ok) {
    const childData: any = await childRes.json()
    for (const block of childData.results || []) {
      if (block.type === 'child_database') {
        databases.push({ id: block.id, title: block.child_database?.title || 'Sem título' })
      }
    }
  }

  // 2) Busca global por databases cujo parent é esta página (fallback/duplo-checagem).
  const res = await fetch(`${BASE}/search`, {
    method: 'POST', headers: headers(env),
    body: JSON.stringify({ filter: { value: 'database', property: 'object' }, page_size: 100 })
  })
  if (!res.ok) throw new Error(await res.text())
  const data: any = await res.json()
  for (const db of data.results || []) {
    const pid = db.parent?.page_id || ''
    if (norm(pid) === target && !databases.some((d) => d.id === db.id)) {
      databases.push({ id: db.id, title: db.title?.[0]?.plain_text || 'Sem título' })
    }
  }
  return { databases }
}

export async function listPages(env: any, databaseId: string) {
  const { id } = formatId(databaseId)
  const res = await fetch(`${BASE}/databases/${id}/query`, {
    method: 'POST', headers: headers(env), body: JSON.stringify({ page_size: 100 })
  })
  if (!res.ok) throw new Error(await res.text())
  const data: any = await res.json()
  return { pages: (data.results || []).map((p: any) => ({ id: p.id, title: extractTitle(p), url: p.url || '' })) }
}

function extractTitle(page: any): string {
  if (page.properties) {
    for (const v of Object.values<any>(page.properties)) {
      if (v.type === 'title' && v.title?.length) return v.title[0].plain_text || 'Sem título'
    }
  }
  if (page.title?.length) return page.title[0].plain_text || 'Sem título'
  return 'Sem título'
}

async function buildPayload(env: any, title: string, content: string, parentId?: string) {
  const blocks = await parseMarkdownToBlocks(env, content)
  const payload: any = {
    parent: {},
    properties: { title: { title: [{ type: 'text', text: { content: title }, annotations: { bold: true } }] } },
    children: blocks.slice(0, 100),
    icon: { type: 'emoji', emoji: '📝' },
    cover: null
  }
  if (parentId) {
    const { kind, id } = formatId(parentId)
    payload.parent = { [kind]: id }
  } else {
    payload.parent = { type: 'workspace', workspace: true }
  }
  return payload
}

export async function createPage(env: any, title: string, content: string, parentId?: string) {
  const payload = await buildPayload(env, title, content, parentId)
  const res = await fetch(`${BASE}/pages`, { method: 'POST', headers: headers(env), body: JSON.stringify(payload) })
  if (!res.ok) throw new Error(await res.text())
  const data: any = await res.json()
  return { page_id: data.id, url: data.url }
}

export async function appendToPage(env: any, pageId: string, content: string) {
  const blocks = await parseMarkdownToBlocks(env, content)
  const res = await fetch(`${BASE}/blocks/${pageId}/children`, {
    method: 'PATCH', headers: headers(env), body: JSON.stringify({ children: blocks.slice(0, 100) })
  })
  if (!res.ok) throw new Error(await res.text())
  return { blocks_added: Math.min(blocks.length, 100) }
}

export async function previewJson(env: any, title: string, content: string, parentId?: string) {
  return buildPayload(env, title, content, parentId)
}
