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

export async function enrichText(env: any, text: string): Promise<string> {
  if (!env.GEMINI_API_KEY) throw new Error('GEMINI_API_KEY não configurada (wrangler secret put GEMINI_API_KEY)')
  const chunks = splitIntoChunks(text || '')
  const out: string[] = []
  for (let i = 0; i < chunks.length; i++) {
    const continuation = i > 0
      ? '\n\n[NOTA: Este é um trecho de continuação. Mantenha a coerência com o conteúdo anterior.]'
      : ''
    const user = `Anotações originais:${continuation}\n\n${chunks[i]}`
    out.push(await callGemini(env, SYSTEM_PROMPT, user))
  }
  return out.length === 1 ? out[0] : out.join('\n\n')
}

/* ---------------- Tags por IA (curadoria de notas) ---------------- */
const TAGS_PROMPT = `Você gera tags temáticas para anotações de estudo.
Responda APENAS com um array JSON de 3 a 5 strings curtas (1 a 3 palavras cada),
em pt-BR, minúsculas, sem numeração e sem explicação.
Exemplo: ["cálculo","derivadas","limites"]`

function parseTags(raw: string): string[] {
  const clean = (arr: any[]): string[] =>
    arr.map((t) => String(t).trim().toLowerCase()).filter(Boolean).slice(0, 5)
  try {
    const m = raw.match(/\[[\s\S]*\]/)
    const arr = JSON.parse(m ? m[0] : raw)
    if (Array.isArray(arr)) return clean(arr)
  } catch { /* cai no fallback */ }
  return clean(raw.split(/[,\n]/).map((s) => s.replace(/^[-*\d.\s"]+/, '').replace(/["[\]]/g, '').trim()))
}

/** Gera 3–5 tags a partir do texto. Falha silenciosa (retorna []) — não bloqueia o enrich. */
export async function generateTags(env: any, text: string): Promise<string[]> {
  if (!env.GEMINI_API_KEY) return []
  const sample = (text || '').slice(0, 6000)
  if (!sample.trim()) return []
  try {
    return parseTags(await callGemini(env, TAGS_PROMPT, sample))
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
export async function generateTitle(env: any, text: string): Promise<string> {
  if (!env.GEMINI_API_KEY) return ''
  const sample = (text || '').slice(0, 6000)
  if (!sample.trim()) return ''
  try {
    return cleanTitle(await callGemini(env, TITLE_PROMPT, sample))
  } catch { return '' }
}

/* ---------------- Resumo semanal por IA ---------------- */
const WEEKLY_PROMPT = `Você resume, em pt-BR, o que a pessoa estudou na semana a partir das anotações dela.
Produza em Markdown: um parágrafo curto de visão geral e, em seguida, uma lista com os
principais temas e conceitos vistos. Tom encorajador e útil. Seja conciso (máx. ~200 palavras).`

/** Resume as notas da semana (array { title, text }) em Markdown. */
export async function summarizeWeek(env: any, notes: { title?: string; text?: string }[]): Promise<string> {
  if (!env.GEMINI_API_KEY) throw new Error('GEMINI_API_KEY não configurada (wrangler secret put GEMINI_API_KEY)')
  const corpus = (notes || [])
    .map((n) => `### ${n.title || 'Nota'}\n${(n.text || '').slice(0, 3000)}`)
    .join('\n\n')
    .slice(0, 30000)
  if (!corpus.trim()) throw new Error('Sem anotações nesta semana para resumir.')
  return callGemini(env, WEEKLY_PROMPT, `Anotações da semana:\n\n${corpus}`)
}
