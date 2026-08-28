/**
 * Grafo de conhecimento — modelo de dados da visão "constelação" (tipo Obsidian).
 *
 * Três tipos de aresta, cada uma com um significado diferente:
 *  - `course` : nota → curso. É o agrupamento LÓGICO (cada curso vira um hub).
 *  - `tag`    : nota ↔ nota que compartilham tags da curadoria por IA (peso = tags em comum).
 *  - `link`   : nota → nota por link explícito `[[Título da nota]]` escrito no texto.
 *
 * Tudo é derivado do que já existe no Dexie (notes.tags, notes.course_id, texto),
 * então o grafo funciona 100% offline e não exige campo novo no schema.
 */

import { buildIndex, tagPairs, contentPairs, tagStems, tokenize, bestMatch } from './similarity.js'

/** Tags da nota (campo `tags` é JSON string vinda da IA). Tolerante a lixo. */
export function parseTags(raw) {
  try {
    const a = JSON.parse(raw || '[]')
    return Array.isArray(a) ? a.map((t) => String(t).trim()).filter(Boolean) : []
  } catch { return [] }
}

/** Normaliza título/tag para casar links sem depender de acento, caixa ou espaço. */
export function normalizeKey(s) {
  return (s || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().trim().replace(/\s+/g, ' ')
}

/** Extrai links `[[Título]]` (ou `[[Título|apelido]]`) de um texto. */
export function extractWikiLinks(text) {
  const out = []
  const re = /\[\[([^\]|]{1,120})(?:\|[^\]]*)?\]\]/g
  let m
  while ((m = re.exec(text || '')) !== null) out.push(m[1].trim())
  return out
}

/** Texto pesquisável da nota (original + enriquecido). */
function fullText(n) {
  return (n.original_text || '') + '\n' + (n.enriched_text || '')
}

/** Tamanho "de conteúdo" da nota, em palavras (raio do nó e meta dos cards). */
export function wordCount(text) {
  const t = (text || '').replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').trim()
  return t ? t.split(/\s+/).length : 0
}

export const GRAPH_DEFAULTS = {
  tagLinks: true,      // arestas nota-nota por assunto em comum (radicais das tags)
  similarity: true,    // arestas nota-nota por semelhança de conteúdo (TF-IDF)
  wikiLinks: true,     // arestas nota-nota por [[link]]
  courseHubs: true,    // nos de curso como hub
  tagNodes: false,     // mostrar as tags como nos proprios
  isolated: true,      // manter notas sem nenhuma conexao
  bridgesOnly: false,  // so as pontes: descarta ligacoes por tag dentro do mesmo curso
  groupBy: 'curso'     // 'curso' | 'assunto' | 'livre' — o que atrai os nos entre si
  // A COR do agrupamento não entra aqui de propósito: é decisão de pintura, não
  // de topologia, e mudá-la não pode custar uma reconstrução do índice TF-IDF.
  // Mora no estado da tela (src/screens/Graph.jsx).
}

/**
 * Constrói `{ nodes, links, stats }` a partir das notas e cursos.
 * Nós: `c:<id>` (curso), `n:<id>` (nota), `t:<tag>` (tag).
 * O campo `group` é o que a simulação usa para atrair notas do mesmo curso.
 */
export function buildGraph(notes = [], courses = [], opts = {}) {
  const o = { ...GRAPH_DEFAULTS, ...opts }
  const courseById = new Map(courses.map((c) => [c.id, c]))

  const nodes = []
  const byId = new Map()
  const add = (n) => { nodes.push(n); byId.set(n.id, n); return n }

  // ---- nós de curso (hubs de agrupamento) ----
  if (o.courseHubs) {
    const used = new Set(notes.map((n) => n.course_id).filter(Boolean))
    for (const id of used) {
      const c = courseById.get(id)
      if (!c) continue
      // Em "assunto"/"livre" o hub não deve puxar as notas do curso para junto de si:
      // recebe um grupo só dele, e a coesão passa a ser do tema (ou de ninguém).
      const group = o.groupBy === 'curso' ? id : 'c:' + id
      add({ id: 'c:' + id, kind: 'course', refId: id, label: c.name || 'Curso', shape: c.shape || 'dot', group, degree: 0 })
    }
  }

  // Índice TF-IDF do corpus — a base tanto das arestas por assunto quanto das
  // de semelhança de conteúdo. Uma passada só, reaproveitada em todo o resto.
  const docs = notes.map((n) => ({
    id: 'n:' + n.id,
    key: n.id + '@' + (n.updated_at || ''), // cache de tokenização (ver similarity.js)
    title: n.title || '',
    tags: parseTags(n.tags),
    // Nota migrada costuma ter só o enriquecido; a crua, só o original. Usa os dois.
    text: (n.original_text || '') + '\n' + (n.enriched_text || '')
  }))
  const index = buildIndex(docs)

  // O "assunto" de uma nota (usado no agrupamento por tema) é o RADICAL de tag
  // mais compartilhado com as outras notas — estável e independente da ordem em
  // que a IA devolveu as tags. Sem tags, cai no termo mais característico do texto.
  const stemDocs = new Map()
  // Grafia mais frequente de cada radical: o radical ("modelag") serve para casar,
  // mas é ilegível como rótulo de legenda — o que a pessoa escreveu é "modelagem
  // de dados", e é isso que precisa aparecer na cor do aglomerado.
  const stemSpellings = new Map()
  for (const d of docs) {
    const set = new Set()
    for (const tag of d.tags) {
      for (const s of tagStems(tag)) {
        set.add(s)
        if (!stemSpellings.has(s)) stemSpellings.set(s, new Map())
        const m = stemSpellings.get(s)
        const label = tag.trim().toLowerCase()
        m.set(label, (m.get(label) || 0) + 1)
      }
    }
    for (const s of set) stemDocs.set(s, (stemDocs.get(s) || 0) + 1)
  }
  const stemLabel = (s) => {
    const m = stemSpellings.get(s)
    if (!m) return s
    return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0]
  }
  const topicOf = (doc) => {
    let best = null
    let bestScore = 0
    for (const tag of doc.tags) {
      for (const s of tagStems(tag)) {
        const score = stemDocs.get(s) || 0
        if (score > bestScore || (score === bestScore && best && s < best)) { best = s; bestScore = score }
      }
    }
    if (best) return best
    // Sem tags: o termo mais característico do TÍTULO. O corpo do texto não serve
    // de tema — a primeira página costuma ser analogia de abertura ("copo",
    // "cérebro"), o que jogava a nota num aglomerado sem sentido nenhum.
    const vec = index.vectors.get(doc.id)
    if (!vec) return null
    let top = null
    let topW = -1
    for (const t of new Set(tokenize(doc.title || ''))) {
      const w = vec.get(t) ?? (index.idf.get(t) || 0) / 10
      if (w > topW) { top = t; topW = w }
    }
    return top
  }
  const topicById = new Map(docs.map((d) => [d.id, topicOf(d)]))

  // ---- nós de nota ----
  const titleIndex = new Map() // título normalizado → id do nó (resolve [[links]])
  for (const n of notes) {
    const label = n.title && n.title !== 'Sem título' ? n.title : 'Sem título'
    const tags = parseTags(n.tags)
    const topic = topicById.get('n:' + n.id) || null
    const node = add({
      id: 'n:' + n.id,
      kind: 'note',
      refId: n.id,
      label,
      group: o.groupBy === 'assunto' ? (topic || 'sem-tema')
        : o.groupBy === 'livre' ? 'n:' + n.id
          : (n.course_id || 'sem-curso'),
      topic,
      courseId: n.course_id || null,
      shape: courseById.get(n.course_id)?.shape || 'dot',
      tags,
      words: wordCount(n.original_text),
      enriched: !!n.enriched_text,
      notion: !!n.notion_url,
      updated_at: n.updated_at,
      degree: 0
    })
    const key = normalizeKey(label)
    if (key && key !== 'sem titulo' && !titleIndex.has(key)) titleIndex.set(key, node.id)
  }

  const links = []
  const seen = new Set()

  /** Ponte: liga duas notas de CURSOS DIFERENTES (a conexão mais interessante do grafo). */
  const isBridge = (a, b) => {
    const na = byId.get(a)
    const nb = byId.get(b)
    return !!na && !!nb && na.kind === 'note' && nb.kind === 'note'
      && !!na.courseId && !!nb.courseId && na.courseId !== nb.courseId
  }

  const pushLink = (a, b, kind, weight = 1, shared = null) => {
    if (a === b || !byId.has(a) || !byId.has(b)) return
    const key = kind + '|' + (a < b ? a + '>' + b : b + '>' + a)
    if (seen.has(key)) return
    seen.add(key)
    links.push({ source: a, target: b, kind, weight, shared, cross: isBridge(a, b) })
    byId.get(a).degree++
    byId.get(b).degree++
  }

  // ---- aresta nota → curso ----
  if (o.courseHubs) {
    for (const n of notes) {
      if (n.course_id && byId.has('c:' + n.course_id)) pushLink('c:' + n.course_id, 'n:' + n.id, 'course')
    }
  }

  // ---- índice tag → notas ----
  const tagIndex = new Map()
  for (const n of notes) {
    for (const t of parseTags(n.tags)) {
      const key = normalizeKey(t)
      if (!key) continue
      if (!tagIndex.has(key)) tagIndex.set(key, { label: t, ids: [] })
      tagIndex.get(key).ids.push('n:' + n.id)
    }
  }

  if (o.tagNodes) {
    // Tag vira nó: nota → tag (mostra "assuntos" atravessando cursos diferentes).
    for (const [key, { label, ids }] of tagIndex) {
      if (ids.length < 2) continue // tag usada uma vez só não conecta nada
      add({ id: 't:' + key, kind: 'tag', refId: label, label, group: o.groupBy === 'assunto' ? key : 't:' + key, degree: 0 })
      for (const id of ids) pushLink('t:' + key, id, 'tag')
    }
  } else if (o.tagLinks) {
    // Sem nós de tag: liga nota↔nota por assunto. O casamento é por RADICAL, não
    // pela frase inteira — é o que faz "cultura analítica" e "cultura organizacional"
    // se acharem. O peso é a raridade dos radicais em comum (ver similarity.js).
    for (const p of tagPairs(docs, index)) {
      // "Só pontes": esconde o que já é óbvio (notas do mesmo curso) e deixa
      // à vista apenas o que atravessa disciplinas.
      if (o.bridgesOnly && !isBridge(p.a, p.b)) continue
      pushLink(p.a, p.b, 'tag', p.weight, p.shared)
    }
  }

  // ---- semelhança de conteúdo (funciona mesmo em nota SEM tag) ----
  if (o.similarity) {
    const already = (a, b) => seen.has('tag|' + (a < b ? a + '>' + b : b + '>' + a))
    for (const p of contentPairs(index, { exclude: already })) {
      if (o.bridgesOnly && !isBridge(p.a, p.b)) continue
      if (already(p.a, p.b)) continue
      pushLink(p.a, p.b, 'similar', p.score)
    }
  }

  // ---- links explícitos [[Título]] ----
  if (o.wikiLinks) {
    for (const n of notes) {
      for (const raw of extractWikiLinks(fullText(n))) {
        const target = titleIndex.get(normalizeKey(raw))
        if (target) pushLink('n:' + n.id, target, 'link')
      }
    }
  }

  // ---- resgate: nenhuma nota fica ilhada ----
  // Uma nota sem tags e de assunto único (típico logo depois de importar) só teria
  // a aresta do curso. Em vez de deixá-la boiando, liga na nota mais parecida que
  // houver, mesmo abaixo do piso de semelhança.
  if (o.similarity && !o.bridgesOnly) {
    const noteNeighbours = new Map()
    for (const l of links) {
      const a = byId.get(l.source)
      const b = byId.get(l.target)
      if (a?.kind !== 'note' || b?.kind !== 'note') continue
      noteNeighbours.set(a.id, (noteNeighbours.get(a.id) || 0) + 1)
      noteNeighbours.set(b.id, (noteNeighbours.get(b.id) || 0) + 1)
    }
    const isNote = (id) => byId.get(id)?.kind === 'note'
    for (const d of docs) {
      if (noteNeighbours.get(d.id)) continue
      const hit = bestMatch(index, d.id, isNote)
      if (hit && hit.score > 0.015) pushLink(d.id, hit.other, 'similar', hit.score)
    }
  }

  // ---- descarta notas isoladas, se pedido ----
  let finalNodes = nodes
  if (!o.isolated) {
    finalNodes = nodes.filter((n) => n.degree > 0)
    const keep = new Set(finalNodes.map((n) => n.id))
    for (let i = links.length - 1; i >= 0; i--) {
      if (!keep.has(links[i].source) || !keep.has(links[i].target)) links.splice(i, 1)
    }
  }

  /**
   * COR POR AGRUPAMENTO. `group` é o ímã do layout; `colorKey` é o que a tela
   * pinta — quase sempre a mesma coisa, com duas diferenças de propósito:
   *  · em "livre" não existe agrupamento (cada nó é seu próprio grupo), então a
   *    cor cai no curso: sem isso o modo livre seria um arco-íris de um nó cada,
   *    que é o mesmo que não ter cor;
   *  · agrupando por assunto, o hub de curso fica NEUTRO — ele não pertence a
   *    tema nenhum, e pintá-lo do tema de uma nota qualquer seria mentira.
   */
  const colorKeyOf = (n) => {
    if (n.kind === 'tag') return null
    if (o.groupBy === 'assunto') return n.kind === 'course' ? null : (n.topic || null)
    return n.kind === 'course' ? n.refId : (n.courseId || 'sem-curso')
  }
  const groupSize = new Map()
  for (const n of finalNodes) {
    const key = colorKeyOf(n)
    n.colorKey = key
    if (key) groupSize.set(key, (groupSize.get(key) || 0) + 1)
  }
  const labelForGroup = (key) => {
    if (o.groupBy === 'assunto') return stemLabel(key)
    if (key === 'sem-curso') return 'Sem curso'
    return courseById.get(key)?.name || 'Curso'
  }
  // Ordem por tamanho: o aglomerado maior sempre recebe a primeira cor, então a
  // paleta não embaralha inteira quando uma nota nova entra na base.
  const groups = [...groupSize.entries()]
    .sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))
    .map(([key, size], index) => ({ key, size, index, label: labelForGroup(key) }))

  const noteNodes = finalNodes.filter((n) => n.kind === 'note')
  return {
    nodes: finalNodes,
    links,
    groups,
    groupBy: o.groupBy,
    stats: {
      notes: noteNodes.length,
      courses: finalNodes.filter((n) => n.kind === 'course').length,
      tags: finalNodes.filter((n) => n.kind === 'tag').length,
      links: links.length,
      bridges: links.filter((l) => l.cross).length,
      orphans: noteNodes.filter((n) => n.degree === 0).length
    }
  }
}

/** Mapa id → vizinhos (destaca a vizinhança no hover/seleção). */
export function neighborIndex(links) {
  const map = new Map()
  const touch = (a, b) => {
    if (!map.has(a)) map.set(a, new Set())
    map.get(a).add(b)
  }
  for (const l of links) { touch(l.source, l.target); touch(l.target, l.source) }
  return map
}

/**
 * Conexões de UMA nota (seção "Conexões" no detalhe):
 * `{ outgoing, backlinks, related }` — já resolvidas em objetos de nota.
 */
export function noteConnections(note, allNotes = []) {
  if (!note) return { outgoing: [], backlinks: [], related: [] }
  const others = allNotes.filter((n) => n.id !== note.id)
  const titleIndex = new Map()
  for (const n of others) {
    const k = normalizeKey(n.title)
    if (k && k !== 'sem titulo' && !titleIndex.has(k)) titleIndex.set(k, n)
  }

  const outgoing = []
  const seenOut = new Set()
  for (const raw of extractWikiLinks(fullText(note))) {
    const hit = titleIndex.get(normalizeKey(raw))
    if (hit && !seenOut.has(hit.id)) { seenOut.add(hit.id); outgoing.push(hit) }
  }

  const myKey = normalizeKey(note.title)
  const backlinks = myKey && myKey !== 'sem titulo'
    ? others.filter((n) => extractWikiLinks(fullText(n)).some((raw) => normalizeKey(raw) === myKey))
    : []

  // "Relacionadas" usa o MESMO motor do Grafo (radicais de tag + semelhança de
  // conteúdo), então o que aparece aqui é exatamente o que o grafo desenha —
  // inclusive para notas sem tag nenhuma.
  const docOf = (n) => ({
    id: n.id,
    title: n.title || '',
    tags: parseTags(n.tags),
    text: (n.original_text || '') + '\n' + (n.enriched_text || '')
  })
  const index = buildIndex([note, ...others].map(docOf))
  const myStems = new Set()
  for (const tag of parseTags(note.tags)) for (const s of tagStems(tag)) myStems.add(s)
  const myVec = index.vectors.get(note.id)

  const related = others
    .map((n) => {
      let score = 0
      for (const tag of parseTags(n.tags)) {
        for (const s of tagStems(tag)) if (myStems.has(s)) score += index.idf.get(s) || 0
      }
      const vec = index.vectors.get(n.id)
      if (myVec && vec) {
        let dot = 0
        for (const [t, w] of myVec) { const o = vec.get(t); if (o) dot += w * o }
        score += dot * 3 // conteúdo pesa menos que uma tag em comum, mas conta
      }
      return { note: n, score }
    })
    .filter((x) => x.score >= 0.6 && !seenOut.has(x.note.id))
    .sort((a, b) => b.score - a.score || (b.note.updated_at || '').localeCompare(a.note.updated_at || ''))
    .slice(0, 6)

  return { outgoing, backlinks, related }
}
