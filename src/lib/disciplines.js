/**
 * Disciplinas dos programas (FIA, PUCRS): rótulos, progresso do portal,
 * prévia do "registrar tempo assistido" e leitura de legendas.
 *
 * Tudo aqui é puro (sem Dexie, sem rede) para as telas poderem recalcular a
 * cada render sem custo.
 */

export const DISCIPLINE_STATUSES = [
  { value: 'pendente', label: 'A cursar' },
  { value: 'cursando', label: 'Cursando' },
  { value: 'concluida', label: 'Concluída' }
]
const STATUS_LABELS = Object.fromEntries(DISCIPLINE_STATUSES.map((s) => [s.value, s.label]))
export const disciplineStatusLabel = (v) => STATUS_LABELS[v] || STATUS_LABELS.pendente

export const PROFILES = [
  { value: 'fia', label: 'FIA' },
  { value: 'pucrs', label: 'PUCRS' }
]
export const profileLabel = (p) => PROFILES.find((x) => x.value === p)?.label || p || ''

/** Perfil do portal a que a disciplina está ligada ('fia' | 'pucrs' | null). */
export function profileOf(discipline) {
  const p = String(discipline?.portal_key || '').split(':')[0]
  return PROFILES.some((x) => x.value === p) ? p : null
}

/** Frequência mínima exigida pelos dois programas. */
export const ATTENDANCE_MIN = 0.75

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
/** '2026-08' → 'ago 2026'. */
export function periodLabel(period) {
  const m = String(period || '').match(/^(\d{4})-(\d{2})/)
  if (!m) return ''
  return `${MESES[Number(m[2]) - 1] || m[2]} ${m[1]}`
}

/** "NN · Título" (sem número quando não há). */
export function disciplineName(d) {
  if (!d) return ''
  return d.number != null ? `${String(d.number).padStart(2, '0')} · ${d.title}` : d.title
}

export function compareDisciplines(a, b) {
  const an = a.number ?? 9999
  const bn = b.number ?? 9999
  if (an !== bn) return an - bn
  return String(a.title).localeCompare(String(b.title), 'pt-BR')
}

// ---------------------------------------------------------------- aulas / partes

/** A partir daqui a aula conta como vista na tela (mesmo corte do relatório do pos). */
export const DONE_RATIO = 0.95

export function parseParts(lesson) {
  if (Array.isArray(lesson?.parts)) return lesson.parts
  try {
    const a = JSON.parse(lesson?.parts || '[]')
    return Array.isArray(a) ? a : []
  } catch { return [] }
}

export const isVideoLesson = (l) => parseParts(l).some((p) => p.duracao_s)

/** Fração registrada de uma parte (0..1). */
export function partRatio(p) {
  if (!p?.duracao_s) return 0
  return Math.max(0, Math.min(1, (p.posicao_s || 0) / p.duracao_s))
}

/** Soma o que o portal registrou vs. a duração, só nas aulas com vídeo. */
export function lessonStats(lessons) {
  let duration = 0, registered = 0, videos = 0, done = 0
  for (const l of lessons || []) {
    const parts = parseParts(l)
    if (!parts.some((p) => p.duracao_s)) continue
    videos++
    let ld = 0, lr = 0
    for (const p of parts) {
      if (!p.duracao_s) continue
      ld += p.duracao_s
      lr += Math.min(p.posicao_s || 0, p.duracao_s)
    }
    duration += ld
    registered += lr
    if (ld && lr / ld >= DONE_RATIO) done++
  }
  return { duration, registered, ratio: duration ? registered / duration : 0, videos, done }
}

/**
 * Estimativa de tempo REAL do "registrar tempo" (assistir), espelhando o
 * `Watcher.estimar_segundos_reais` do agente: a reprodução é pausada em tempo
 * real, então só conta o que ainda falta assistir de cada parte, dividido pela
 * velocidade. Partes já com ≥95% são puladas (a menos de `doZero`). Usa o ponto
 * médio da faixa de parada [95%, 99.9%] como alvo, igual ao agente.
 */
export function assistirEstimateSeconds(lessons, { velocidade = 2, doZero = false } = {}) {
  const TARGET = (0.95 + 0.999) / 2
  const v = velocidade > 0 ? velocidade : 1
  let total = 0
  for (const l of lessons || []) {
    for (const p of parseParts(l)) {
      const dur = p.duracao_s
      if (!dur) continue
      const pos = doZero ? 0 : Math.min(p.posicao_s || 0, dur)
      if (!doZero && pos >= dur * DONE_RATIO) continue // já assistida
      total += Math.max(dur * TARGET - pos, 0) / v
    }
  }
  return total
}

/** 5025 → '1h 23min' (sem segundos: é leitura de painel, não cronômetro). */
export function hoursLabel(seconds) {
  const s = Math.max(0, Math.round(seconds || 0))
  const h = Math.floor(s / 3600)
  const m = Math.round((s % 3600) / 60)
  if (!h) return `${m}min`
  return m ? `${h}h ${String(m).padStart(2, '0')}min` : `${h}h`
}

/** 754 → '12:34' / 5025 → '1:23:45' (minutagem de legenda). */
export function clockLabel(seconds) {
  const s = Math.max(0, Math.floor(seconds || 0))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

// ---------------------------------------------------------------- arquivos

export const FILE_KINDS = [
  { value: 'slides', label: 'Slides' },
  { value: 'ebook', label: 'E-book' },
  { value: 'legenda', label: 'Legendas' },
  { value: 'complementar', label: 'Complementares' },
  { value: 'figura', label: 'Figuras' },
  { value: 'outro', label: 'Outros' }
]
const FILE_KIND_LABELS = Object.fromEntries(FILE_KINDS.map((k) => [k.value, k.label]))
export const fileKindLabel = (k) => FILE_KIND_LABELS[k] || FILE_KIND_LABELS.outro

/**
 * Tipo provável pelo nome/tamanho — mesma heurística do `extract_discipline.py`
 * do runbook: "slide"/"apoio"/"material N" são slides; "ebook" ou PDF grande é
 * e-book; `.vtt` é legenda.
 */
export function guessFileKind(name, size = 0) {
  const low = String(name || '').toLowerCase()
  if (low.endsWith('.vtt') || low.endsWith('.srt')) return 'legenda'
  if (/\.(png|jpe?g|webp|gif|avif)$/.test(low)) return 'figura'
  if (low.includes('ebook') || low.includes('e-book')) return 'ebook'
  if (low.includes('slide') || low.includes('apoio') || /^material\s*\d/.test(low)) return 'slides'
  if (low.endsWith('.pdf') && size > 12e6) return 'ebook'
  if (low.endsWith('.pdf')) return 'complementar'
  return 'outro'
}

/** Content-Type para o upload quando o navegador não souber (.vtt costuma vir vazio). */
export function mimeFor(name, fallback = '') {
  if (fallback) return fallback
  const low = String(name || '').toLowerCase()
  if (low.endsWith('.pdf')) return 'application/pdf'
  if (low.endsWith('.vtt')) return 'text/vtt'
  if (low.endsWith('.srt') || low.endsWith('.txt')) return 'text/plain'
  if (low.endsWith('.md')) return 'text/markdown'
  return 'application/octet-stream'
}

export function sizeLabel(bytes) {
  const b = Number(bytes) || 0
  if (b < 1024) return `${b} B`
  if (b < 1024 * 1024) return `${Math.round(b / 1024)} KB`
  return `${(b / 1024 / 1024).toFixed(b < 10 * 1024 * 1024 ? 1 : 0)} MB`
}

// ---------------------------------------------------------------- legendas (WebVTT)

function vttTime(t) {
  const m = String(t).trim().match(/(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})/)
  if (!m) return 0
  return (Number(m[1] || 0) * 3600) + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, '0')) / 1000
}

/**
 * Legenda → falas com minutagem. Junta linhas repetidas (as legendas
 * autogeradas repetem a mesma frase em cues seguidos) e tira tags de estilo.
 */
export function parseVtt(text) {
  const out = []
  const blocks = String(text || '').replace(/\r/g, '').split(/\n\n+/)
  for (const b of blocks) {
    const lines = b.split('\n').map((l) => l.trim()).filter(Boolean)
    const ti = lines.findIndex((l) => l.includes('-->'))
    if (ti < 0) continue
    const [a, z] = lines[ti].split('-->')
    const body = lines.slice(ti + 1).join(' ').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()
    if (!body) continue
    const prev = out[out.length - 1]
    if (prev && (prev.text === body || prev.text.endsWith(body))) { prev.end = vttTime(z); continue }
    out.push({ start: vttTime(a), end: vttTime(z), text: body })
  }
  return out
}

// ---------------------------------------------------------------- fila do portal

export const JOB_STATUS_LABEL = {
  fila: 'Na fila', rodando: 'Rodando', concluida: 'Concluída', falhou: 'Falhou', cancelada: 'Cancelada'
}
export const isActiveJob = (j) => j?.status === 'fila' || j?.status === 'rodando'

/** O que cada tarefa do portal faz (o agente executa por tipo). */
export const JOB_KIND_LABEL = { sync: 'Progresso', files: 'Arquivos', assistir: 'Registrar tempo' }
export const jobKindLabel = (k) => JOB_KIND_LABEL[k] || 'Tarefa'

/** Resumo curto do resultado de uma tarefa (vem no progress.resumo ao concluir). */
export function jobResumoLabel(r) {
  if (!r || typeof r !== 'object') return ''
  if (r.enviados != null) return `${r.enviados} arquivo(s)${r.duplicados ? ` · ${r.duplicados} já existiam` : ''}${r.erros ? ` · ${r.erros} falhas` : ''}`
  if (r.creditado_s != null) return `${Math.round((r.creditado_s || 0) / 60)} min creditados · ${r.partes || 0} parte(s)`
  if (r.lessons != null || r.disciplines_matched != null) return `${r.lessons || 0} aula(s) lidas`
  return ''
}
