import { db, uid, nowISO } from '../db/db.js'

/**
 * Imagens inline no editor (colar com Ctrl+V). Princípio:
 *  - O texto da nota guarda só um placeholder compacto: `![alt]({{IMG_id}})`.
 *  - O base64 real fica em `db.note_images` (LOCAL-ONLY — nunca vai ao D1/outbox).
 *  - Antes da IA, os placeholders viram `___IMAGE_MARKER_N___` (o prompt preserva).
 *  - Depois da IA, os marcadores voltam a virar os placeholders originais.
 *  - Ao exportar pro Notion (ou renderizar), o placeholder expande para o data:URL,
 *    e o parser do Notion cuida do upload (notion.ts → uploadBase64Image).
 *
 * Espelha o fluxo do app antigo (MyNotesApp/static/js/app.js), porém com persistência.
 */

export const MAX_IMAGE_BYTES = 8 * 1024 * 1024 // 8 MB por imagem colada

/** Lê um File/Blob como data:URL (base64). */
export function fileToDataURL(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
}

/**
 * Salva a imagem colada e devolve o markdown-placeholder a inserir no texto.
 * `noteId` pode ser null (em Sessão a nota nasce na 1ª digitação): a resolução
 * é sempre pelo id do placeholder, então não depende do vínculo.
 */
export async function storeImage(noteId, file) {
  if (file.size > MAX_IMAGE_BYTES) throw new Error('Imagem muito grande (máx. 8 MB).')
  const data = await fileToDataURL(file)
  const imageId = 'IMG_' + uid()
  const alt = `Imagem colada às ${new Date().toLocaleTimeString('pt-BR')}`
  await db.note_images.put({ id: imageId, note_id: noteId || null, data, alt, created_at: nowISO() })
  return { imageId, alt, markdown: `\n![${alt}]({{${imageId}}})\n` }
}

/** Ids de placeholder presentes no texto (na ordem em que aparecem). */
export function placeholderIds(text) {
  const ids = []
  const re = /\(\{\{([^}]+)\}\}\)/g
  let m
  while ((m = re.exec(text || ''))) ids.push(m[1])
  return ids
}

/**
 * Substitui TODAS as imagens markdown (`![alt](url)` e placeholders) por marcadores
 * `___IMAGE_MARKER_N___` antes de enviar à IA. Devolve { markered, map }.
 */
export function toMarkers(text) {
  const map = {}
  let i = 0
  const markered = (text || '').replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (match) => {
    const marker = `___IMAGE_MARKER_${i}___`
    map[marker] = match
    i++
    return marker
  })
  return { markered, map }
}

/** Restaura os marcadores preservados pela IA para o markdown original. */
export function fromMarkers(text, map) {
  let result = text || ''
  for (const marker of Object.keys(map || {})) {
    result = result.split(marker).join(map[marker])
  }
  return result
}

/**
 * Expande placeholders `![alt]({{IMG_id}})` para `![alt](data:...base64...)`,
 * buscando o base64 em `db.note_images`. URLs externas/normais ficam intactas.
 * Use ao renderizar a prévia e ao exportar pro Notion.
 */
export async function expandPlaceholders(text) {
  if (!text) return text
  const ids = [...new Set(placeholderIds(text))]
  if (!ids.length) return text
  const rows = await db.note_images.bulkGet(ids)
  const byId = {}
  rows.forEach((r, idx) => { if (r) byId[ids[idx]] = r.data })
  // Resolvido → vira o data:URL; não resolvido (ex.: imagem local ausente em outro
  // dispositivo ou após reset) → texto, nunca um `![]({{id}})` quebrado que faria o
  // Notion recusar com "Invalid image url".
  return text.replace(/!\[([^\]]*)\]\(\{\{([^}]+)\}\}\)/g, (match, alt, id) =>
    byId[id] ? `![${alt}](${byId[id]})` : '*(imagem indisponível neste dispositivo)*')
}

/**
 * Insere um trecho na posição do cursor de um textarea (controlado pelo React).
 * Devolve o novo valor e a posição do caret para restaurar após o render.
 */
export function insertAtCursor(textarea, insertText, currentValue) {
  const start = textarea?.selectionStart ?? currentValue.length
  const end = textarea?.selectionEnd ?? currentValue.length
  const next = currentValue.slice(0, start) + insertText + currentValue.slice(end)
  return { next, caret: start + insertText.length }
}

/**
 * Handler de paste reutilizável: detecta imagem no clipboard, salva e insere o
 * placeholder. Chama `onInsert({ next, caret })` com o texto atualizado. Retorna
 * true se tratou uma imagem (para o chamador saber que houve preventDefault).
 */
export async function handleImagePaste(e, { noteId, textarea, value, onInsert, onError }) {
  const items = e.clipboardData?.items
  if (!items) return false
  for (const item of items) {
    if (item.type && item.type.startsWith('image/')) {
      e.preventDefault()
      const file = item.getAsFile()
      if (!file) return false
      try {
        const { markdown } = await storeImage(noteId, file)
        onInsert(insertAtCursor(textarea, markdown, value))
      } catch (err) {
        onError?.(err.message || 'Falha ao colar a imagem.')
      }
      return true
    }
  }
  return false
}
