/**
 * Semelhança entre notas — o motor por trás das arestas do Grafo.
 *
 * POR QUE ISTO EXISTE: casar tags por string exata quase nunca liga nada. A IA
 * etiqueta cada nota isoladamente, então sai "cultura analítica" numa e "cultura
 * organizacional" noutra; "transformação data-driven" e "transformação digital".
 * Falam do mesmo assunto e não casavam em nenhum caractere — o grafo ficava com
 * ilhas por curso e ZERO ponte entre cursos.
 *
 * A solução tem duas camadas, ambas 100% locais (nada vai para o servidor):
 *  1. Tags casadas por RADICAL de palavra, não pela frase inteira: "cultura
 *     analítica" e "cultura organizacional" compartilham `cultur`. Cada radical
 *     vale pela sua raridade (IDF), então um termo onipresente como "dados" não
 *     liga o grafo inteiro sozinho.
 *  2. Semelhança de CONTEÚDO (TF-IDF + cosseno) sobre título/tags/texto, que
 *     funciona mesmo em nota sem tag alguma.
 */

/** Palavras que não carregam assunto (pt-BR + resíduos comuns de markdown). */
const STOPWORDS = new Set([
  'a', 'as', 'o', 'os', 'um', 'uma', 'uns', 'umas', 'de', 'do', 'da', 'dos', 'das', 'em', 'no', 'na',
  'nos', 'nas', 'por', 'para', 'pra', 'com', 'sem', 'sob', 'sobre', 'entre', 'ate', 'apos', 'ante',
  'e', 'ou', 'mas', 'nem', 'que', 'se', 'ao', 'aos', 'la', 'lo', 'ela', 'ele', 'elas', 'eles',
  'isso', 'isto', 'aquilo', 'este', 'esta', 'esse', 'essa', 'aquele', 'aquela', 'seu', 'sua', 'seus',
  'suas', 'meu', 'minha', 'nosso', 'nossa', 'qual', 'quais', 'quando', 'onde', 'como', 'porque',
  'mais', 'menos', 'muito', 'muita', 'pouco', 'todo', 'toda', 'todos', 'todas', 'outro', 'outra',
  'ser', 'sao', 'foi', 'era', 'sera', 'ter', 'tem', 'tinha', 'ha', 'ja', 'nao', 'sim', 'tambem',
  'pode', 'podem', 'deve', 'devem', 'fazer', 'faz', 'seja', 'sendo', 'estar', 'esta', 'estao',
  'assim', 'entao', 'ainda', 'apenas', 'cada', 'qualquer', 'exemplo', 'caso', 'forma', 'partir',
  'atraves', 'dentro', 'fora', 'antes', 'depois', 'sempre', 'nunca', 'aqui', 'ali', 'nota', 'aula'
])

/** Minúsculas sem acento — a base de qualquer comparação aqui. */
export function fold(s) {
  return (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}

/**
 * Radical aproximado em pt-BR. Não é um stemmer linguístico completo (RSLP seria
 * exagero aqui): resolve plural e gênero, que é o que faz "analítica"/"analítico"
 * e "decisão"/"decisões" caírem no mesmo balde.
 */
export function stem(word) {
  let w = word
  // plural
  if (w.length > 4) {
    if (/oes$/.test(w)) w = w.slice(0, -3) + 'ao'
    else if (/ais$/.test(w)) w = w.slice(0, -3) + 'al'
    else if (/eis$/.test(w)) w = w.slice(0, -3) + 'el'
    else if (/ois$/.test(w)) w = w.slice(0, -3) + 'ol'
    else if (/uis$/.test(w)) w = w.slice(0, -3) + 'ul'
    // Nada de "-ns → -m" (homens→homem): quebra o vocabulário técnico em inglês,
    // que é metade deste corpus — "plugins" virava "plugim" e não casava com "plugin".
    else if (/s$/.test(w)) w = w.slice(0, -1)
  }
  // advérbio → adjetivo
  if (w.length > 7 && /mente$/.test(w)) w = w.slice(0, -5)
  // gênero / vogal temática ("analitica"/"analitico" → "analitic")
  if (w.length > 5 && /[aoe]$/.test(w)) w = w.slice(0, -1)
  return w
}

/** Texto → lista de radicais relevantes (sem stopwords, sem números soltos). */
export function tokenize(text) {
  const out = []
  for (const raw of fold(text).split(/[^a-z0-9]+/)) {
    if (raw.length < 3 || raw.length > 28) continue
    if (STOPWORDS.has(raw)) continue
    if (/^\d+$/.test(raw)) continue
    const s = stem(raw)
    if (s.length >= 3 && !STOPWORDS.has(s)) out.push(s)
  }
  return out
}

/** Radicais de uma tag, como conjunto ("cultura de dados" → {cultur, dado}). */
export function tagStems(tag) {
  return new Set(tokenize(tag))
}

// Só os primeiros N chars do texto entram na conta: as notas enriquecidas passam
// de 40k chars e o assunto já está decidido bem antes disso.
const MAX_TEXT = 12000
// Vetor truncado nos termos mais informativos — mantém o cosseno rápido e estável.
const VECTOR_TERMS = 140
// Termos usados para buscar candidatos no índice invertido (evita comparar todos
// contra todos quando a base cresce).
const CANDIDATE_TERMS = 30

/**
 * Cache das contagens por nota. O grafo é reconstruído a cada clique de filtro ou
 * toggle; sem isto, uma base grande retokenizaria megabytes de texto a cada clique.
 * A chave carrega o `updated_at`, então editar a nota invalida a entrada sozinha.
 */
const tfCache = new Map()
const TF_CACHE_MAX = 800

function termFrequencies(d) {
  const key = d.key
  if (key && tfCache.has(key)) return tfCache.get(key)

  const tf = new Map()
  const bump = (tokens, weight) => {
    for (const t of tokens) tf.set(t, (tf.get(t) || 0) + weight)
  }
  // título e tags valem mais que o corpo: são a curadoria do assunto
  bump(tokenize(d.title || ''), 3)
  for (const tag of d.tags || []) bump(tokenize(tag), 3)
  bump(tokenize((d.text || '').slice(0, MAX_TEXT)), 1)

  if (key) {
    if (tfCache.size >= TF_CACHE_MAX) tfCache.delete(tfCache.keys().next().value)
    tfCache.set(key, tf)
  }
  return tf
}

/**
 * Índice TF-IDF do corpus.
 * `docs`: [{ id, title, tags: string[], text, key? }] — `key` liga o cache acima.
 */
export function buildIndex(docs) {
  const df = new Map()
  const raw = []

  for (const d of docs) {
    const tf = termFrequencies(d)
    for (const t of tf.keys()) df.set(t, (df.get(t) || 0) + 1)
    raw.push({ id: d.id, tf })
  }

  const n = Math.max(1, docs.length)
  const idf = new Map()
  for (const [t, c] of df) idf.set(t, Math.log(1 + n / (1 + c)))

  // Vetores normalizados (só os termos de maior peso) + índice invertido.
  const vectors = new Map()
  const postings = new Map()
  for (const { id, tf } of raw) {
    const scored = []
    for (const [t, f] of tf) scored.push([t, (1 + Math.log(f)) * (idf.get(t) || 0)])
    scored.sort((a, b) => b[1] - a[1])
    const top = scored.slice(0, VECTOR_TERMS)
    const norm = Math.sqrt(top.reduce((s, [, w]) => s + w * w, 0)) || 1
    const vec = new Map(top.map(([t, w]) => [t, w / norm]))
    vectors.set(id, vec)
    for (const [t] of top.slice(0, CANDIDATE_TERMS)) {
      if (!postings.has(t)) postings.set(t, [])
      postings.get(t).push(id)
    }
  }

  return { idf, vectors, postings, size: docs.length }
}

/** Cosseno entre dois vetores já normalizados. */
function cosine(a, b) {
  if (!a || !b) return 0
  const [small, big] = a.size <= b.size ? [a, b] : [b, a]
  let dot = 0
  for (const [t, w] of small) {
    const o = big.get(t)
    if (o) dot += w * o
  }
  return dot
}

/**
 * Pares semelhantes por CONTEÚDO. Só os `k` melhores vizinhos de cada nota acima
 * de `min` — é o que impede o grafo de virar um novelo quando tudo é do mesmo tema.
 */
export function contentPairs(index, { k = 4, min = 0.07, exclude } = {}) {
  const best = new Map() // id → [{ other, score }]
  for (const [id, vec] of index.vectors) {
    // candidatos: quem divide algum termo informativo (índice invertido)
    const cand = new Set()
    for (const t of vec.keys()) {
      for (const other of index.postings.get(t) || []) if (other !== id) cand.add(other)
    }
    const scored = []
    for (const other of cand) {
      if (exclude?.(id, other)) continue
      const score = cosine(vec, index.vectors.get(other))
      if (score >= min) scored.push({ other, score })
    }
    scored.sort((a, b) => b.score - a.score)
    best.set(id, scored.slice(0, k))
  }

  // Simetriza: a aresta existe se QUALQUER um dos dois elegeu o outro.
  const out = new Map()
  for (const [id, list] of best) {
    for (const { other, score } of list) {
      const key = id < other ? id + '|' + other : other + '|' + id
      const cur = out.get(key)
      if (!cur || score > cur.score) out.set(key, { a: id, b: other, score })
    }
  }
  return [...out.values()]
}

/**
 * A nota mais parecida com `id`, sem piso de score. Usado só para resgatar notas
 * que ficariam ilhadas — num app de estudo, nó solto não ensina nada.
 */
export function bestMatch(index, id, isEligible) {
  const vec = index.vectors.get(id)
  if (!vec) return null
  let best = null
  let bestScore = 0
  for (const [other, ovec] of index.vectors) {
    if (other === id || (isEligible && !isEligible(other))) continue
    const score = cosine(vec, ovec)
    if (score > bestScore) { best = other; bestScore = score }
  }
  return best ? { other: best, score: bestScore } : null
}

/**
 * Pares que compartilham ASSUNTO via tags, casando radicais em vez da frase inteira.
 * Peso = soma do IDF dos radicais em comum (termo raro conecta mais que termo banal).
 */
export function tagPairs(docs, index, { min = 0.8, k = 8 } = {}) {
  const stemsById = new Map()
  const byStem = new Map()
  for (const d of docs) {
    const set = new Set()
    for (const tag of d.tags || []) for (const s of tagStems(tag)) set.add(s)
    stemsById.set(d.id, set)
    for (const s of set) {
      if (!byStem.has(s)) byStem.set(s, [])
      byStem.get(s).push(d.id)
    }
  }

  const pairs = new Map()
  for (const [s, ids] of byStem) {
    if (ids.length < 2) continue
    const w = index.idf.get(s) ?? Math.log(1 + index.size / 2)
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const key = ids[i] < ids[j] ? ids[i] + '|' + ids[j] : ids[j] + '|' + ids[i]
        const cur = pairs.get(key) || { a: ids[i], b: ids[j], weight: 0, shared: [] }
        cur.weight += w
        cur.shared.push(s)
        pairs.set(key, cur)
      }
    }
  }

  // Corte por peso mínimo e limite de grau (mantém as ligações mais fortes de cada nota).
  const kept = [...pairs.values()].filter((p) => p.weight >= min || p.shared.length >= 2)
  kept.sort((a, b) => b.weight - a.weight)
  const degree = new Map()
  const out = []
  for (const p of kept) {
    const da = degree.get(p.a) || 0
    const db = degree.get(p.b) || 0
    if (da >= k && db >= k) continue
    degree.set(p.a, da + 1)
    degree.set(p.b, db + 1)
    out.push(p)
  }
  return out
}
