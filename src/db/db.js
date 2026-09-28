import Dexie from 'dexie'

/**
 * IndexedDB local-first (Dexie). Espelha o schema canônico do D1 (ESPEC §3)
 * com as MESMAS chaves, para sincronização last-write-wins via `updated_at`.
 *
 * `outbox` é a fila de mutações feitas offline; são reenviadas ao Worker
 * quando há conexão (ESPEC §5, observação de sincronização).
 */
export const db = new Dexie('atlas-estudos')

db.version(1).stores({
  // chaves primárias + índices (espelham os índices recomendados do D1)
  courses: 'id, name, archived, created_at',
  goals: 'id, course_id, active, created_at',
  study_sessions: 'id, course_id, status, started_at, created_at',
  notes: 'id, course_id, updated_at, created_at',
  achievements: 'id, unlocked_at',
  // singletons (linha única): gamification(id=1) e settings por chave
  gamification: 'id',
  settings: 'key',
  // fila de sincronização
  outbox: '++seq, entity, op, ref_id, created_at'
})

// v2: imagens coladas no editor. LOCAL-ONLY (base64 nunca vai ao D1/outbox para não
// inflar a sincronização). O texto guarda só o placeholder `![alt]({{IMG_id}})`; aqui
// fica o base64 real, resolvido por id na hora de renderizar/exportar pro Notion.
db.version(2).stores({
  note_images: 'id, note_id, created_at'
})

// v3: tarefas com data-limite (provas/trabalhos/entregas) + Agenda. Espelha o D1 (tasks).
db.version(3).stores({
  tasks: 'id, course_id, due_date, status, updated_at, created_at'
})

// v4: revisão espaçada. `review_items` guarda questão objetiva E flashcard na MESMA
// tabela (o agendamento é o mesmo — ver lib/srs.js); `kind` separa os dois.
// `review_logs` é append-only: uma linha por resposta. É de propósito que não seja
// um contador agregado por dia — contador com last-write-wins entre dispositivos
// perde respostas; log append-only funde sem conflito.
db.version(4).stores({
  review_items: 'id, note_id, course_id, kind, due_date, state, updated_at, created_at',
  review_logs: 'id, item_id, note_id, day, rated_at'
})

// v5: MyPlaces — o segundo app do hub. Tabelas com prefixo `place_` porque o
// Atlas já tem `achievements` (conquistas de estudo) e `notes`: dois apps no
// mesmo banco só convivem se cada um tiver o seu espaço de nomes.
//
// O modelo do app original guardava visitas e fotos DENTRO do lugar (um blob
// JSON no AsyncStorage). Aqui elas viram tabelas próprias de propósito: com
// last-write-wins por linha, uma visita registrada no celular e outra no PC
// sobreviveriam as duas — aninhadas, a última gravação apagaria a outra.
//
// `place_photo_blobs` é LOCAL-ONLY (mesmo princípio de `note_images`): os bytes
// vão para o R2 e só a referência sincroniza; o blob local é o cache que faz a
// foto aparecer instantaneamente e continuar visível offline.
db.version(5).stores({
  places: 'id, name, category, status, is_favorite, rating, updated_at, created_at',
  place_visits: 'id, place_id, date, updated_at, created_at',
  place_photos: 'id, place_id, visit_id, uploaded, updated_at, created_at',
  place_lists: 'id, name, updated_at, created_at',
  place_categories: 'id, name, updated_at, created_at',
  place_achievements: 'id, unlocked_at',
  place_photo_blobs: 'id',
  place_geocode: 'q'
})

// v6: subtipos de categoria (sushi dentro de restaurante) + acompanhantes
// múltiplos por visita + cidade do lugar.
//
// Só `places` e a tabela nova precisam de versão: `companions` da visita é campo
// SEM índice (o filtro varre a lista de visitas do lugar, que tem dezenas de
// linhas, não milhares) e o Dexie não exige bump para campos não indexados.
// Redeclarar `places` aqui acrescenta o índice `subtype` preservando as linhas.
db.version(6).stores({
  places: 'id, name, category, subtype, status, is_favorite, rating, updated_at, created_at',
  place_subtypes: 'id, category, name, updated_at, created_at'
})

// v7: disciplinas dos programas (FIA, PUCRS). Espelha o D1 (migração 0006).
//
// `discipline_lessons` é o espelho do portal (quem escreve é o agente local) e
// `files` guarda só o METADADO dos arquivos: os bytes ficam no R2 e são pedidos
// sob demanda — o vault inteiro tem ~500 MB, que é justamente o volume que o
// Safari despeja de uma origem.
//
// As quatro tabelas redeclaradas ganham o índice `discipline_id` (vínculo
// opcional); as linhas existentes são preservadas.
db.version(7).stores({
  disciplines: 'id, course_id, number, portal_key, updated_at',
  discipline_lessons: 'id, discipline_id, item_id',
  files: 'id, discipline_id, course_id, kind, updated_at',
  notes: 'id, course_id, discipline_id, updated_at, created_at',
  tasks: 'id, course_id, discipline_id, due_date, status, updated_at, created_at',
  study_sessions: 'id, course_id, discipline_id, status, started_at, created_at',
  review_items: 'id, note_id, course_id, discipline_id, kind, due_date, state, updated_at, created_at'
})

export const uid = () =>
  (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now() + '-' + Math.random().toString(16).slice(2))

export const nowISO = () => new Date().toISOString()

/** Garante a linha única de gamificação (single-user, id=1). */
export async function ensureGamification() {
  const g = await db.gamification.get(1)
  if (!g) {
    const row = { id: 1, xp_total: 0, streak_count: 0, streak_last_day: null, updated_at: nowISO() }
    await db.gamification.put(row)
    return row
  }
  return g
}

/** Default de preferências não sensíveis (chaves de API NÃO ficam aqui — §2). */
export async function getSetting(key, fallback) {
  const row = await db.settings.get(key)
  return row ? row.value : fallback
}
export async function setSetting(key, value) {
  await db.settings.put({ key, value })
}
