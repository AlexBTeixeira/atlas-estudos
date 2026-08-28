/**
 * Enriquecimento por IA — porte fiel de ai_service.py (ESPEC §4.2 / §6).
 * - Chunking >15k chars (parágrafos \n\n; se um parágrafo estoura, frases (?<=[.!?])\s+).
 * - Prompt de sistema preservado; marcadores ___IMAGE_MARKER_X___ intactos.
 * - temperature 0.7. Modelo via env (GEMINI_MODEL, default gemini-2.5-flash-lite — NÃO 2.0).
 * - Chamada SEMPRE pelo Worker; a chave é Worker Secret (nunca vai ao cliente).
 */
const MAX_CHUNK = 15000

const SYSTEM_PROMPT = `Você é um tutor que TRANSFORMA anotações cruas de aula em material de estudo de alta qualidade — sem deixá-las genéricas.

PRINCÍPIO CENTRAL: enriquecer ≠ resumir nem reescrever em linguagem genérica de IA. O resultado deve conter MAIS conteúdo útil que o original, fiel ao assunto e às ideias que a pessoa anotou. Nunca achate o texto em frases vagas como "este conteúdo aborda conceitos importantes".

O QUE FAZER:
1. Corrigir ortografia, gramática, pontuação e concordância.
2. Preservar TODAS as ideias, termos técnicos, números, fórmulas e exemplos que a pessoa anotou — desenvolva-os, não os descarte.
3. Completar raciocínios incompletos e explicar o "porquê" por trás de cada conceito de forma clara e precisa.
4. AGREGAR conhecimento correto e relevante: definições rigorosas, relações entre conceitos, casos de uso, armadilhas comuns e exemplos concretos. Só adicione o que for verdadeiro e pertinente ao tema; nunca invente fatos.
5. Organizar de forma lógica e progressiva (do fundamento ao detalhe), mantendo a ordem original quando ela já fizer sentido.

COMO ESTRUTURAR (use Markdown rico e variado — evite a monotonia de só texto e bullets):
- Títulos de seção com ## e subtítulos com ###. NUNCA use #### ou níveis mais profundos.
- **negrito** para termos-chave e \`código\` para identificadores, comandos e símbolos técnicos.
- Listas (- ) para enumerações e listas numeradas (1. ) para passos/sequências.
- TABELAS (sintaxe Markdown com | e linha |---|) sempre que houver comparações, classificações, prós/contras, parâmetros ou dados estruturados — preferível a vários bullets paralelos.
- Citações (> ) para definições formais, enunciados, leis, teoremas ou frases que merecem destaque literal.
- Callouts iniciando a linha com 💡 (dica/insight), ⚠️ (erro comum/cuidado) ou 📌 (ponto essencial a memorizar).
- Blocos de código com cercas \`\`\` (informe a linguagem) para qualquer trecho de código.

IMAGENS: se encontrar marcadores \`___IMAGE_MARKER_X___\`, preserve-os EXATAMENTE na mesma posição — não remova, não modifique, não mova.

Responda em pt-BR. Retorne APENAS o material enriquecido em Markdown, sem preâmbulos como "Aqui está" nem comentários sobre o que você fez.`

function splitIntoChunks(text: string): string[] {
  if (text.length <= MAX_CHUNK) return [text]
  const chunks: string[] = []
  let current = ''
  for (const para of text.split('\n\n')) {
    if (current.length + para.length + 2 > MAX_CHUNK) {
      if (current) { chunks.push(current.trim()); current = para }
      else {
        // parágrafo isolado grande → quebrar por frases
        for (const s of para.split(/(?<=[.!?])\s+/)) {
          if (current.length + s.length + 1 > MAX_CHUNK) {
            if (current) chunks.push(current.trim())
            current = s
          } else current = current ? current + ' ' + s : s
        }
      }
    } else current = current ? current + '\n\n' + para : para
  }
  if (current) chunks.push(current.trim())
  return chunks
}

/* ----------- Provedores de IA (Gemini ↔ Claude), toggle pela plataforma ----------- */
// O cliente envia `provider` no corpo da requisição (preferência local do app).
// As chaves continuam Worker Secrets — nada de chave de terceiros no cliente (§2).
const ANTHROPIC_MODEL_DEFAULT = 'claude-haiku-4-5'

export type Provider = 'gemini' | 'claude'

/** Normaliza a escolha: corpo da requisição > env.AI_PROVIDER > 'gemini'. */
function resolveProvider(env: any, provider?: string): Provider {
  const p = (provider || env.AI_PROVIDER || 'gemini').toString().toLowerCase()
  return p === 'claude' || p === 'anthropic' ? 'claude' : 'gemini'
}

/** Há chave configurada para o provedor escolhido? */
function hasKey(env: any, provider?: string): boolean {
  return resolveProvider(env, provider) === 'claude' ? !!env.ANTHROPIC_API_KEY : !!env.GEMINI_API_KEY
}

/**
 * Mensagem de chave ausente do provedor escolhido, ou `null` se está tudo certo.
 * Serve para rotas que chamam funções de falha silenciosa (ex.: `generateTags`)
 * e ainda assim precisam avisar o cliente de que falta configurar a chave.
 */
export function providerKeyMissing(env: any, provider?: string): string | null {
  return hasKey(env, provider) ? null : missingKeyError(env, provider)
}

/** Mensagem de chave ausente, específica do provedor. */
function missingKeyError(env: any, provider?: string): string {
  return resolveProvider(env, provider) === 'claude'
    ? 'ANTHROPIC_API_KEY não configurada (wrangler secret put ANTHROPIC_API_KEY)'
    : 'GEMINI_API_KEY não configurada (wrangler secret put GEMINI_API_KEY)'
}

async function callGemini(env: any, system: string, user: string): Promise<string> {
  const model = env.GEMINI_MODEL || 'gemini-2.5-flash-lite'
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${env.GEMINI_API_KEY}`
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig: { temperature: 0.7 }
    })
  })
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${await res.text()}`)
  const data: any = await res.json()
  const out = data?.candidates?.[0]?.content?.parts?.map((p: any) => p.text).join('') ?? ''
  if (!out) throw new Error('Resposta vazia da IA')
  return out
}

async function callClaude(env: any, system: string, user: string): Promise<string> {
  const model = env.ANTHROPIC_MODEL || ANTHROPIC_MODEL_DEFAULT
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': env.ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json'
    },
    body: JSON.stringify({
      model,
      max_tokens: 8192,        // obrigatório na API da Anthropic
      temperature: 0.7,        // Haiku 4.5 aceita temperature
      system,
      messages: [{ role: 'user', content: user }]
    })
  })
  if (!res.ok) throw new Error(`Claude ${res.status}: ${await res.text()}`)
  const data: any = await res.json()
  const out = (data?.content || []).filter((b: any) => b.type === 'text').map((b: any) => b.text).join('')
  if (!out) throw new Error('Resposta vazia da IA')
  return out
}

/** Despacha para o provedor escolhido. */
async function callModel(env: any, system: string, user: string, provider?: string): Promise<string> {
  return resolveProvider(env, provider) === 'claude'
    ? callClaude(env, system, user)
    : callGemini(env, system, user)
}

export async function enrichText(env: any, text: string, provider?: string): Promise<string> {
  if (!hasKey(env, provider)) throw new Error(missingKeyError(env, provider))
  const chunks = splitIntoChunks(text || '')
  const out: string[] = []
  for (let i = 0; i < chunks.length; i++) {
    const continuation = i > 0
      ? '\n\n[NOTA: Este é um trecho de continuação. Mantenha a coerência com o conteúdo anterior.]'
      : ''
    const user = `Anotações originais:${continuation}\n\n${chunks[i]}`
    out.push(await callModel(env, SYSTEM_PROMPT, user, provider))
  }
  return out.length === 1 ? out[0] : out.join('\n\n')
}

/* ---------------- Tags por IA (curadoria de notas) ---------------- */
const TAGS_PROMPT = `Você gera tags temáticas para anotações de estudo.
Responda APENAS com um array JSON de 4 a 6 strings curtas (1 a 2 palavras cada),
em pt-BR, minúsculas, sem numeração e sem explicação.
Prefira o termo mais canônico do assunto ("machine learning", "ux", "governança")
em vez de frases longas e específicas da nota ("adoção de ia na logística").
Exemplo: ["cálculo","derivadas","limites"]`

/**
 * Trecho do prompt que entrega o vocabulário JÁ EM USO nas outras notas.
 *
 * Sem isto cada nota é etiquetada no vácuo e o modelo inventa uma frase nova toda
 * vez ("cultura analítica" numa, "cultura organizacional" noutra) — as tags nunca
 * coincidem e o grafo não liga nada. Reaproveitar o vocabulário faz as etiquetas
 * convergirem com o tempo, que é o que dá conexão de verdade entre as notas.
 */
function vocabularyBlock(vocabulary?: string[]): string {
  const vocab = (vocabulary || [])
    .map((t) => String(t).trim().toLowerCase())
    .filter(Boolean)
    .slice(0, 120)
  if (!vocab.length) return ''
  return `\n\nTAGS JÁ USADAS NAS OUTRAS NOTAS desta pessoa:\n${vocab.join(', ')}\n
REGRA: reutilize EXATAMENTE (mesma grafia) as tags acima que couberem nesta nota —
é isso que conecta as anotações entre si. Só invente tag nova quando nenhuma das
existentes descrever o assunto. Devolva a mistura das duas coisas.`
}

function parseTags(raw: string): string[] {
  const clean = (arr: any[]): string[] =>
    arr.map((t) => String(t).trim().toLowerCase()).filter(Boolean).slice(0, 6)
  try {
    const m = raw.match(/\[[\s\S]*\]/)
    const arr = JSON.parse(m ? m[0] : raw)
    if (Array.isArray(arr)) return clean(arr)
  } catch { /* cai no fallback */ }
  return clean(raw.split(/[,\n]/).map((s) => s.replace(/^[-*\d.\s"]+/, '').replace(/["[\]]/g, '').trim()))
}

/**
 * Gera 4–6 tags a partir do texto, reaproveitando o `vocabulary` já em uso nas
 * outras notas. Falha silenciosa (retorna []) — não bloqueia o enrich.
 */
export async function generateTags(env: any, text: string, provider?: string, vocabulary?: string[]): Promise<string[]> {
  if (!hasKey(env, provider)) return []
  const sample = (text || '').slice(0, 6000)
  if (!sample.trim()) return []
  try {
    return parseTags(await callModel(env, TAGS_PROMPT + vocabularyBlock(vocabulary), sample, provider))
  } catch { return [] }
}

/* ---------------- Título por IA ---------------- */
const TITLE_PROMPT = `Você cria um título curto e descritivo para uma anotação de estudo.
Regras: pt-BR; 3 a 7 palavras; específico ao conteúdo (cite o tema/assunto real, não algo genérico);
sem aspas, sem ponto final, sem markdown, sem prefixos como "Título:".
Responda APENAS com o título, em uma única linha.`

function cleanTitle(raw: string): string {
  const line = (raw || '').split('\n').map((s) => s.trim()).find(Boolean) || ''
  return line
    .replace(/^["'`#*\s-]+/, '')
    .replace(/^t[íi]tulo:?\s*/i, '')
    .replace(/["'`*]+$/, '')
    .replace(/\.+$/, '')
    .trim()
    .slice(0, 80)
}

/** Gera um título a partir do texto. Falha silenciosa (retorna '') — não bloqueia o enrich. */
export async function generateTitle(env: any, text: string, provider?: string): Promise<string> {
  if (!hasKey(env, provider)) return ''
  const sample = (text || '').slice(0, 6000)
  if (!sample.trim()) return ''
  try {
    return cleanTitle(await callModel(env, TITLE_PROMPT, sample, provider))
  } catch { return '' }
}

/* ---------------- Resumo dos últimos estudos por IA ---------------- */
const WEEKLY_PROMPT = `Você resume, em pt-BR, o que a pessoa andou estudando a partir das anotações recentes dela.
Produza em Markdown: um parágrafo curto de visão geral e, em seguida, uma lista com os
principais temas e conceitos vistos. Tom encorajador e útil. Seja conciso (máx. ~200 palavras).`

/** Resume as últimas notas (array { title, text }) em Markdown. */
export async function summarizeWeek(env: any, notes: { title?: string; text?: string }[], provider?: string): Promise<string> {
  if (!hasKey(env, provider)) throw new Error(missingKeyError(env, provider))
  const corpus = (notes || [])
    .map((n) => `### ${n.title || 'Nota'}\n${(n.text || '').slice(0, 3000)}`)
    .join('\n\n')
    .slice(0, 30000)
  if (!corpus.trim()) throw new Error('Sem anotações recentes para resumir.')
  return callModel(env, WEEKLY_PROMPT, `Anotações recentes:\n\n${corpus}`, provider)
}

/* ---------------- Material de revisão (questões objetivas + flashcards) ---------------- */

const REVIEW_PROMPT = `Você transforma uma anotação de estudo em material de REVISÃO ESPAÇADA de alta qualidade.

Produza DOIS tipos de item, ambos em pt-BR e SOMENTE sobre o que está na anotação:

1) QUESTÕES OBJETIVAS de múltipla escolha:
   - Enunciado claro e autocontido (quem responde NÃO está com a anotação na frente).
   - EXATAMENTE 4 alternativas, todas plausíveis e do mesmo tamanho/registro.
   - Uma única correta. Os distratores devem ser erros REAIS que alguém cometeria
     (confundir conceitos vizinhos, inverter causa e efeito, trocar a unidade),
     nunca alternativas absurdas ou de descarte óbvio.
   - Nada de "todas as anteriores", "nenhuma das anteriores" ou pistas gramaticais.
   - Uma explicação curta (1–2 frases) dizendo POR QUE a correta é correta.
   - Cubra o que importa: definições, relações entre conceitos, aplicação, armadilhas.

2) FLASHCARDS (frente/verso):
   - Frente: UMA pergunta/estímulo atômico (um conceito por carta), respondível de cabeça.
   - Verso: resposta direta e completa em 1–3 frases; inclua o termo técnico exato.
   - Prefira "por que / como / qual a diferença entre" a perguntas de sim ou não.
   - Não repita a mesma ideia em duas cartas.

PROIBIDO: inventar fatos que não estão na anotação; citar "o texto", "a nota", "o autor"
ou "segundo o material" (o item deve fazer sentido sozinho); usar markdown, cercas de
código ou emojis; escrever preâmbulos.

FORMATO DA RESPOSTA — apenas um objeto JSON válido, sem cercas e sem comentários:
{"questoes":[{"pergunta":"...","alternativas":["...","...","...","..."],"correta":0,"explicacao":"..."}],"flashcards":[{"frente":"...","verso":"..."}]}
O campo "correta" é o ÍNDICE (0 a 3) da alternativa correta dentro de "alternativas".`

export interface ReviewDraft {
  questions: { front: string; options: string[]; answer_index: number; back: string }[]
  flashcards: { front: string; back: string }[]
}

/**
 * Quantidade "adequada" de itens por nota — proporcional ao tamanho do conteúdo.
 * Nota curta com 12 flashcards vira repetição; aula longa com 3 deixa buraco.
 */
export function reviewTargets(len: number): { questions: number; flashcards: number } {
  if (len < 700) return { questions: 2, flashcards: 3 }
  if (len < 1800) return { questions: 4, flashcards: 5 }
  if (len < 4000) return { questions: 6, flashcards: 8 }
  if (len < 9000) return { questions: 8, flashcards: 11 }
  return { questions: 10, flashcards: 14 }
}

/** Extrai o primeiro objeto JSON da resposta (tolera cercas ```json e texto ao redor). */
function extractJson(raw: string): any {
  const text = (raw || '').replace(/```json/gi, '```').split('```').join('\n')
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  const slice = text.slice(start, end + 1)
  try { return JSON.parse(slice) } catch { /* segue */ }
  // Segunda tentativa: modelos às vezes deixam vírgula sobrando antes de } ou ].
  try { return JSON.parse(slice.replace(/,\s*([}\]])/g, '$1')) } catch { return null }
}

const clean = (v: any, max = 600): string => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

/**
 * Valida e normaliza o rascunho da IA. Item malformado é DESCARTADO em silêncio —
 * é melhor gerar 5 questões boas que 8 com uma sem resposta correta (que ficaria
 * eternamente na fila marcada como "errei").
 */
function normalizeDraft(data: any): ReviewDraft {
  const out: ReviewDraft = { questions: [], flashcards: [] }
  const qs = Array.isArray(data?.questoes) ? data.questoes : Array.isArray(data?.questions) ? data.questions : []
  for (const q of qs) {
    const front = clean(q?.pergunta ?? q?.question ?? q?.enunciado, 800)
    const rawOpts = Array.isArray(q?.alternativas) ? q.alternativas : Array.isArray(q?.options) ? q.options : []
    const options = rawOpts.map((o: any) => clean(o, 300)).filter(Boolean)
    const answer = Number(q?.correta ?? q?.answer ?? q?.answer_index)
    if (!front || options.length < 3 || options.length > 6) continue
    if (!Number.isInteger(answer) || answer < 0 || answer >= options.length) continue
    if (new Set(options.map((o) => o.toLowerCase())).size !== options.length) continue // alternativas repetidas
    out.questions.push({ front, options, answer_index: answer, back: clean(q?.explicacao ?? q?.explanation, 600) })
  }
  const fs = Array.isArray(data?.flashcards) ? data.flashcards : Array.isArray(data?.cards) ? data.cards : []
  for (const f of fs) {
    const front = clean(f?.frente ?? f?.front ?? f?.pergunta, 400)
    const back = clean(f?.verso ?? f?.back ?? f?.resposta, 800)
    if (!front || !back) continue
    out.flashcards.push({ front, back })
  }
  return out
}

/**
 * Gera questões objetivas e flashcards a partir do conteúdo de UMA nota.
 * Diferente de `generateTags`, aqui a falha NÃO é silenciosa: quem chama (o
 * backfill e o botão da nota) precisa saber que não deu, para poder repetir.
 */
export async function generateReviewItems(
  env: any,
  { title, text }: { title?: string; text: string },
  provider?: string
): Promise<ReviewDraft> {
  if (!hasKey(env, provider)) throw new Error(missingKeyError(env, provider))
  // Teto de contexto: o material de revisão sai do miolo da nota, não precisa dos 100k.
  const sample = (text || '').slice(0, 12000)
  if (sample.trim().length < 120) throw new Error('Nota curta demais para gerar revisão.')

  const t = reviewTargets(sample.length)
  const user = [
    `Gere EXATAMENTE ${t.questions} questões objetivas e ${t.flashcards} flashcards.`,
    title ? `Título da anotação: ${title}` : '',
    '',
    'Anotação:',
    sample
  ].filter(Boolean).join('\n')

  const draft = normalizeDraft(extractJson(await callModel(env, REVIEW_PROMPT, user, provider)))
  if (!draft.questions.length && !draft.flashcards.length) throw new Error('A IA não devolveu itens válidos.')
  return draft
}
