/**
 * Metadados de curso compartilhados (UI + dados). Tipos e situações são enums
 * de string estáveis (gravados em D1/Dexie); os rótulos são pt-BR.
 *
 * Distinção visual continua sendo por FORMA (CategoryGlyph), nunca por cor —
 * tipo/situação são texto/meta, não viram cor.
 */

export const COURSE_KINDS = [
  { value: 'graduacao', label: 'Graduação' },
  { value: 'pos', label: 'Pós-graduação' },
  { value: 'mba', label: 'MBA' },
  { value: 'mestrado', label: 'Mestrado' },
  { value: 'doutorado', label: 'Doutorado' },
  { value: 'extensao', label: 'Extensão' },
  { value: 'livre', label: 'Curso livre' },
  { value: 'certificacao', label: 'Certificação' },
  { value: 'bootcamp', label: 'Bootcamp' },
  { value: 'disciplina', label: 'Disciplina isolada' },
  { value: 'outro', label: 'Outro' }
]

export const COURSE_STATUSES = [
  { value: 'ativo', label: 'Ativo' },
  { value: 'pausado', label: 'Pausado' },
  { value: 'concluido', label: 'Concluído' }
]

const KIND_LABELS = Object.fromEntries(COURSE_KINDS.map((k) => [k.value, k.label]))
const STATUS_LABELS = Object.fromEntries(COURSE_STATUSES.map((s) => [s.value, s.label]))

export const kindLabel = (v) => KIND_LABELS[v] || ''
export const statusLabel = (v) => STATUS_LABELS[v] || ''

/** Normaliza uma URL digitada (adiciona https:// se faltar esquema). Vazio → null. */
export function normalizeUrl(raw) {
  const v = (raw || '').trim()
  if (!v) return null
  if (/^https?:\/\//i.test(v)) return v
  return 'https://' + v
}
