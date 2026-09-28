import { db, uid, nowISO, setSetting, getSetting } from './db.js'
import { api, enqueue, flushOutbox } from '../api/client.js'
import { saveNote } from './repo.js'
import { syncItemsCourse } from './review-repo.js'
import { mimeFor } from '../lib/disciplines.js'

/**
 * Disciplinas dos programas, no contrato local-first de sempre (Dexie primeiro,
 * outbox depois). Duas exceções, ambas de propósito:
 *
 *  · `discipline_lessons` é espelho do portal escrito pelo agente local. O
 *    cliente só LÊ: a descida substitui a tabela inteira.
 *  · Arquivos sobem direto ao R2 (fora do outbox, como as fotos) e só com rede:
 *    um PDF de 30 MB guardado no IndexedDB "para subir depois" é exatamente o
 *    que faz o Safari despejar a origem.
 *
 * Nada aqui cria curso. Disciplina nasce dentro de um curso que já existe.
 */

const PORTAL_CONFIG_KEY = 'portal_config'

let pulling = false
export async function pullDisciplines() {
  if (pulling) return { skipped: true }
  pulling = true
  try {
    let bundle
    try {
      bundle = await api.getDisciplinesBundle()
    } catch (e) {
      return { failed: true, error: e?.detail || e?.message || '' }
    }
    const { disciplines = [], lessons = [], files = [], portal = null } = bundle || {}
    // Pendências locais de disciplina (ainda subindo) não podem ser apagadas
    // só porque o servidor ainda não as conhece.
    const pendingIds = new Set(
      (await db.outbox.where('entity').equals('discipline').toArray()).map((o) => o.ref_id)
    )
    await db.transaction('rw', db.disciplines, db.discipline_lessons, db.files, async () => {
      const serverIds = new Set(disciplines.map((d) => d.id))
      for (const d of disciplines) {
        const local = await db.disciplines.get(d.id)
        if (!local || (local.updated_at || '') <= (d.updated_at || '')) await db.disciplines.put(d)
      }
      // Sumiu do servidor (excluída noutro aparelho) e não está esperando subir daqui.
      for (const local of await db.disciplines.toArray()) {
        if (!serverIds.has(local.id) && !pendingIds.has(local.id)) await db.disciplines.delete(local.id)
      }
      await db.discipline_lessons.clear()
      if (lessons.length) await db.discipline_lessons.bulkPut(lessons)
      await db.files.clear()
      if (files.length) await db.files.bulkPut(files)
    })
    if (portal) await setSetting(PORTAL_CONFIG_KEY, portal)
    return { disciplines: disciplines.length, lessons: lessons.length, files: files.length }
  } finally {
    pulling = false
  }
}

/** Mapa perfil → curso lido na última descida (`{ fia, pucrs }`). */
export async function localPortalConfig() {
  return (await getSetting(PORTAL_CONFIG_KEY, null)) || { fia: null, pucrs: null }
}
export async function savePortalConfig(patch) {
  const cfg = await api.portal.setConfig(patch)
  await setSetting(PORTAL_CONFIG_KEY, cfg)
  return cfg
}

// ---------------------------------------------------------------- disciplinas

export async function saveDiscipline(partial) {
  const cur = partial.id ? await db.disciplines.get(partial.id) : null
  const course_id = partial.course_id ?? cur?.course_id
  if (!course_id || !(await db.courses.get(course_id))) {
    throw new Error('A disciplina precisa de um curso que já existe.')
  }
  const num = partial.number !== undefined ? partial.number : cur?.number
  const row = {
    id: cur?.id || partial.id || uid(),
    course_id,
    number: num === '' || num == null || !Number.isFinite(Number(num)) ? null : Number(num),
    title: String(partial.title ?? cur?.title ?? '').trim() || 'Sem nome',
    professor: (partial.professor ?? cur?.professor ?? '') || null,
    period: (partial.period ?? cur?.period ?? '') || null,
    status: partial.status ?? cur?.status ?? 'pendente',
    // O Worker deriva a chave do portal pelo número quando o curso é um programa
    // mapeado; mudar o número aqui precisa soltar a chave antiga.
    portal_key: partial.number !== undefined && cur && Number(partial.number) !== cur.number ? null : (cur?.portal_key ?? null),
    notion_page_id: partial.notion_page_id ?? cur?.notion_page_id ?? null,
    notion_url: partial.notion_url ?? cur?.notion_url ?? null,
    created_at: cur?.created_at || nowISO(),
    updated_at: nowISO()
  }
  await db.disciplines.put(row)
  await enqueue('discipline', 'upsert', row, row.id)
  flushOutbox().then(() => pullDisciplines())
  return row
}

/**
 * Exclui a disciplina. Notas, tarefas, sessões e itens de revisão são SOLTOS
 * (o campo volta a vazio), nunca apagados. Os arquivos saem do R2 no servidor.
 */
export async function deleteDiscipline(id) {
  await db.transaction('rw', [db.disciplines, db.discipline_lessons, db.files, db.notes, db.tasks, db.review_items, db.study_sessions], async () => {
    await db.disciplines.delete(id)
    await db.discipline_lessons.where('discipline_id').equals(id).delete()
    await db.files.where('discipline_id').equals(id).delete()
    for (const t of [db.notes, db.tasks, db.review_items, db.study_sessions]) {
      await t.where('discipline_id').equals(id).modify({ discipline_id: null })
    }
  })
  await enqueue('discipline', 'upsert', { id, _deleted: true }, id)
  flushOutbox()
}

/** Liga (ou solta, com `null`) uma nota a uma disciplina — e a revisão dela junto. */
export async function linkNoteToDiscipline(noteId, disciplineId) {
  const note = await db.notes.get(noteId)
  if (!note) return
  let course_id = note.course_id
  if (disciplineId) {
    const d = await db.disciplines.get(disciplineId)
    if (!d) return
    course_id = d.course_id // a disciplina define o programa
  }
  await saveNote({ id: noteId, course_id, discipline_id: disciplineId || null })
  await syncItemsCourse(noteId, course_id, disciplineId || null)
}

/** Nova nota já dentro da disciplina (volta o registro para abrir). */
export async function createNoteInDiscipline(discipline) {
  return saveNote({ course_id: discipline.course_id, discipline_id: discipline.id, title: 'Sem título' })
}

// ---------------------------------------------------------------- arquivos

async function sha256Hex(blob) {
  const buf = await blob.arrayBuffer()
  const hash = await crypto.subtle.digest('SHA-256', buf)
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Sobe UM arquivo. Devolve `{ row, duplicate }`. */
export async function uploadDisciplineFile(discipline, file, kind) {
  if (!navigator.onLine) throw new Error('Sem conexão: arquivos sobem direto para o servidor.')
  const blob = file.type ? file : new Blob([file], { type: mimeFor(file.name) })
  const row = await api.uploadFile({
    id: uid(),
    discipline_id: discipline.id,
    name: file.name,
    kind,
    sha256: await sha256Hex(blob),
    blob
  })
  const { duplicate, ...clean } = row
  await db.files.put(clean)
  return { row: clean, duplicate: !!duplicate }
}

export async function renameDisciplineFile(id, patch) {
  const row = await api.patchFile(id, patch)
  await db.files.put(row)
  return row
}

export async function deleteDisciplineFile(id) {
  await db.files.delete(id)
  await enqueue('file', 'delete', { id }, id)
  flushOutbox()
}
