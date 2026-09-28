import { db, uid, nowISO } from '../../db/db.js'
import { api, enqueue, flushOutbox } from '../../api/client.js'
import { earnedAchievements } from '../lib/achievements.js'
import { normalizeCompanions, visitCompanions } from '../lib/companions.js'
import { subtypeId } from '../lib/subtypes.js'
import { HISTORY_START } from '../lib/csv-import.js'
import { uploadPendingPhotos, forgetPhotoUrl } from '../lib/photos.js'

/**
 * Repositório de Lugares — mesmo local-first do resto do Atlas: grava no Dexie
 * (instantâneo, offline), enfileira no outbox, o Worker resolve por
 * last-write-wins em `updated_at`.
 *
 * DIFERENÇA IMPORTANTE em relação ao MyPlaces nativo: lá um lugar era um objeto
 * aninhado (visitas e fotos dentro dele) num único blob de AsyncStorage. Aqui
 * cada coisa é uma linha própria. Não é preciosismo de schema: com last-write-
 * wins, uma visita registrada no celular e outra registrada no PC antes de
 * sincronizar são DUAS linhas que convivem — aninhadas, a segunda gravação do
 * lugar inteiro apagaria a primeira visita sem aviso.
 *
 * Em compensação, as telas continuam recebendo o objeto aninhado que o app
 * sempre teve, via `hydratePlaces` — o porte das regras (nota média, conquistas,
 * estatísticas) ficou idêntico ao original.
 */

const clean = (s) => String(s ?? '').trim()

// ---------------------------------------------------------------- leitura

/**
 * Junta lugares + visitas + fotos numa única passada.
 *
 * É O(n) com três leituras de tabela em vez de uma consulta por lugar: com 500
 * lugares, o caminho ingênuo faria 1000 idas ao IndexedDB só para desenhar a
 * lista de Explorar.
 */
export async function hydratePlaces(places) {
  const [visits, photos] = await Promise.all([
    db.place_visits.toArray(),
    db.place_photos.toArray()
  ])
  const visitsBy = new Map()
  for (const v of visits) {
    if (!visitsBy.has(v.place_id)) visitsBy.set(v.place_id, [])
    visitsBy.get(v.place_id).push(v)
  }
  const photosBy = new Map()
  for (const p of photos) {
    if (!photosBy.has(p.place_id)) photosBy.set(p.place_id, [])
    photosBy.get(p.place_id).push(p)
  }
  return places.map((p) => {
    // Os campos "sim/não" vêm do banco como 0/1 (SQLite não tem booleano) e são
    // convertidos AQUI, não na tela: `{visit.poa_em_dobro && <Badge/>}` com o
    // valor 0 faz o React desenhar um "0" solto no meio do cartão.
    const vs = (visitsBy.get(p.id) || [])
      // `companions` e resolvido AQUI, uma vez, e nao em cada tela: ele pode vir
      // como array (Dexie), string JSON (D1) ou so `companion` no singular (todo
      // registro anterior a esta versao). Deixar essa decisao para a UI daria
      // tres leituras diferentes do mesmo campo em cinco lugares.
      .map((v) => ({ ...v, poa_em_dobro: !!v.poa_em_dobro, companions: visitCompanions(v) }))
      .sort((a, b) => String(b.date).localeCompare(String(a.date)))
    const ph = (photosBy.get(p.id) || []).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
    return {
      ...p,
      is_favorite: !!p.is_favorite,
      is_permanently_closed: !!p.is_permanently_closed,
      tags: parseTags(p.tags),
      visits: vs,
      photos: ph,
      // Fotos do lugar primeiro, depois as das visitas (a ordem do carrossel no
      // app nativo). A capa escolhida à mão fura a fila.
      gallery: orderGallery(ph, p.cover_photo_id)
    }
  })
}

function orderGallery(photos, coverId) {
  const own = photos.filter((p) => !p.visit_id)
  const fromVisits = photos.filter((p) => p.visit_id)
  const ordered = [...own, ...fromVisits]
  if (!coverId) return ordered
  const cover = ordered.find((p) => p.id === coverId)
  return cover ? [cover, ...ordered.filter((p) => p.id !== coverId)] : ordered
}

function parseTags(raw) {
  if (Array.isArray(raw)) return raw
  try {
    const arr = JSON.parse(raw || '[]')
    return Array.isArray(arr) ? arr : []
  } catch { return [] }
}

export async function allPlaces() {
  return hydratePlaces(await db.places.toArray())
}

export async function getPlace(id) {
  const row = await db.places.get(id)
  if (!row) return null
  return (await hydratePlaces([row]))[0]
}

export const allLists = () => db.place_lists.toArray()
export const getList = (id) => db.place_lists.get(id)
export const allCategories = () => db.place_categories.toArray()

// ---------------------------------------------------------------- escrita

/**
 * Grava um lugar (novo ou existente) e sincroniza.
 * `patch` são só os campos que mudam — o resto da linha é preservado, para uma
 * edição de nome não zerar a nota nem as coordenadas.
 */
export async function savePlace(patch) {
  const now = nowISO()
  const existing = patch.id ? await db.places.get(patch.id) : null
  const row = {
    id: patch.id || uid(),
    // `patch` é PARCIAL: `recomputeRating` manda só `{id, rating}`, e o toggle de
    // favorito só `{id, is_favorite}`. Cair no default quando o campo não veio
    // renomeava o lugar para "Sem nome" ao registrar uma visita — a linha inteira
    // vai para o D1 por last-write-wins, então o apagão ia junto para o servidor.
    name: patch.name !== undefined ? (clean(patch.name) || 'Sem nome') : (existing?.name || 'Sem nome'),
    category: patch.category || existing?.category || 'other',
    address: clean(patch.address ?? existing?.address),
    lat: patch.lat !== undefined ? patch.lat : (existing?.lat ?? null),
    lng: patch.lng !== undefined ? patch.lng : (existing?.lng ?? null),
    notes: clean(patch.notes ?? existing?.notes),
    rating: patch.rating !== undefined ? patch.rating : (existing?.rating ?? 0),
    tags: JSON.stringify(patch.tags ?? parseTags(existing?.tags)),
    is_favorite: (patch.is_favorite ?? existing?.is_favorite) ? 1 : 0,
    status: patch.status || existing?.status || 'visited',
    subtype: patch.subtype !== undefined ? clean(patch.subtype) : (existing?.subtype ?? ''),
    city: patch.city !== undefined ? clean(patch.city) : (existing?.city ?? ''),
    cover_photo_id: patch.cover_photo_id !== undefined ? patch.cover_photo_id : (existing?.cover_photo_id ?? null),
    is_permanently_closed: (patch.is_permanently_closed ?? existing?.is_permanently_closed) ? 1 : 0,
    closed_at: patch.closed_at !== undefined ? patch.closed_at : (existing?.closed_at ?? null),
    created_at: existing?.created_at || now,
    updated_at: now
  }
  await db.places.put(row)
  await enqueue('place', 'upsert', row, row.id)
  scheduleSync()
  return row
}

/**
 * Exclusão de lugar: some com visitas e fotos junto.
 *
 * No D1 as FKs são `ON DELETE CASCADE`, então o servidor limpa sozinho; aqui é
 * preciso apagar à mão E enfileirar os tombstones das fotos, porque o objeto no
 * R2 não cai por FK — sem isso a foto ficaria ocupando espaço para sempre.
 */
export async function deletePlace(id) {
  const [visits, photos] = await Promise.all([
    db.place_visits.where('place_id').equals(id).toArray(),
    db.place_photos.where('place_id').equals(id).toArray()
  ])
  await db.transaction('rw', db.places, db.place_visits, db.place_photos, db.place_photo_blobs, async () => {
    await db.places.delete(id)
    await db.place_visits.bulkDelete(visits.map((v) => v.id))
    await db.place_photos.bulkDelete(photos.map((p) => p.id))
    await db.place_photo_blobs.bulkDelete(photos.map((p) => p.id))
  })
  // Tira o lugar de qualquer lista em que estivesse (a lista é dona da relação).
  for (const list of await db.place_lists.toArray()) {
    if ((list.place_ids || []).includes(id)) {
      await saveList({ ...list, place_ids: list.place_ids.filter((p) => p !== id) })
    }
  }
  for (const p of photos) await enqueue('place_photo', 'upsert', { id: p.id, _deleted: true }, p.id)
  await enqueue('place', 'upsert', { id, _deleted: true }, id)
  scheduleSync()
}

export async function toggleFavorite(id) {
  const p = await db.places.get(id)
  if (!p) return null
  return savePlace({ id, is_favorite: !p.is_favorite })
}

/** "Este lugar fechou" — registra QUANDO fechou, que é o que a ficha exibe depois. */
export async function togglePermanentlyClosed(id) {
  const p = await db.places.get(id)
  if (!p) return null
  const next = !p.is_permanently_closed
  return savePlace({ id, is_permanently_closed: next, closed_at: next ? nowISO() : null })
}

export async function markVisited(id) {
  return savePlace({ id, status: 'visited' })
}

export async function setCoverPhoto(placeId, photoId) {
  return savePlace({ id: placeId, cover_photo_id: photoId })
}

/**
 * Duplicar: copia os dados, NÃO copia o histórico.
 * Zera nota, favorito e visitas de propósito — duplicar existe para cadastrar a
 * outra unidade da mesma rede, e herdar as visitas de uma diria que se esteve
 * num lugar onde nunca se pôs o pé.
 */
export async function duplicatePlace(id) {
  const p = await getPlace(id)
  if (!p) return null
  return savePlace({
    name: `${p.name} (cópia)`,
    category: p.category,
    subtype: p.subtype || '',
    city: p.city || '',
    address: p.address,
    lat: p.lat,
    lng: p.lng,
    notes: p.notes,
    rating: 0,
    tags: p.tags,
    is_favorite: false,
    status: p.status
  })
}

// ---------------------------------------------------------------- visitas

/**
 * Registra (ou edita) uma visita e RECALCULA a nota do lugar como média das
 * visitas com nota — a regra do app original. Registrar visita também tira o
 * lugar da wishlist: ir ao lugar é a definição de já ter ido.
 */
export async function saveVisit(placeId, patch) {
  const now = nowISO()
  const existing = patch.id ? await db.place_visits.get(patch.id) : null
  const companions = normalizeCompanions(
    patch.companions !== undefined ? patch.companions : visitCompanions(existing)
  )
  const row = {
    id: patch.id || uid(),
    place_id: placeId,
    date: patch.date || existing?.date || now,
    rating: patch.rating ?? existing?.rating ?? 0,
    comment: clean(patch.comment ?? existing?.comment),
    // A lista e a fonte da verdade; `companion` (singular) recebe o primeiro dela.
    // A coluna antiga continua gravada de proposito: e o que mantem os registros
    // ja existentes legiveis e um aparelho com a versao anterior do app coerente.
    companions: companions,
    companion: companions[0] ?? null,
    poa_em_dobro: (patch.poa_em_dobro ?? existing?.poa_em_dobro) ? 1 : 0,
    created_at: existing?.created_at || now,
    updated_at: now
  }
  await db.place_visits.put(row)
  await enqueue('place_visit', 'upsert', row, row.id)
  await recomputeRating(placeId, { promoteFromWishlist: true })
  scheduleSync()
  return row
}

export async function deleteVisit(visitId) {
  const v = await db.place_visits.get(visitId)
  if (!v) return
  // As fotos daquela visita vão junto: são fotos DAQUELA ida.
  const photos = await db.place_photos.where('visit_id').equals(visitId).toArray()
  await db.place_visits.delete(visitId)
  for (const p of photos) await deletePhotoRow(p)
  await enqueue('place_visit', 'upsert', { id: visitId, _deleted: true }, visitId)
  await recomputeRating(v.place_id)
  scheduleSync()
}

/**
 * A nota do lugar é DERIVADA das visitas — nunca digitada depois da primeira.
 * Sem nenhuma visita avaliada ela volta a zero, e não fica pendurada num número
 * que veio de uma visita já apagada.
 */
async function recomputeRating(placeId, { promoteFromWishlist = false } = {}) {
  const place = await db.places.get(placeId)
  if (!place) return
  const visits = await db.place_visits.where('place_id').equals(placeId).toArray()
  const rated = visits.filter((v) => v.rating > 0).map((v) => v.rating)
  const rating = rated.length
    ? Math.round((rated.reduce((a, b) => a + b, 0) / rated.length) * 10) / 10
    : 0
  const patch = { id: placeId, rating }
  if (promoteFromWishlist && place.status === 'wishlist') patch.status = 'visited'
  await savePlace(patch)
}

// ---------------------------------------------------------------- fotos

/** Remove a foto (linha + blob local + objeto no R2, via tombstone no outbox). */
export async function deletePhotoRow(photo) {
  await db.place_photos.delete(photo.id)
  await db.place_photo_blobs.delete(photo.id)
  forgetPhotoUrl(photo.id) // devolve a object URL ao navegador
  const place = await db.places.get(photo.place_id)
  if (place?.cover_photo_id === photo.id) await savePlace({ id: photo.place_id, cover_photo_id: null })
  await enqueue('place_photo', 'upsert', { id: photo.id, _deleted: true }, photo.id)
  scheduleSync()
}

export async function deletePhoto(photoId) {
  const p = await db.place_photos.get(photoId)
  if (p) await deletePhotoRow(p)
}

// ---------------------------------------------------------------- listas

export async function saveList(patch) {
  const now = nowISO()
  const existing = patch.id ? await db.place_lists.get(patch.id) : null
  const row = {
    id: patch.id || uid(),
    name: clean(patch.name) || 'Sem nome',
    description: clean(patch.description ?? existing?.description),
    emoji: patch.emoji || existing?.emoji || '⭐',
    place_ids: patch.place_ids ?? existing?.place_ids ?? [],
    created_at: existing?.created_at || now,
    updated_at: now
  }
  await db.place_lists.put(row)
  // O D1 guarda `place_ids` como JSON string; o Dexie guarda o array. A conversão
  // fica na borda para as telas nunca precisarem parsear nada.
  await enqueue('place_list', 'upsert', { ...row, place_ids: JSON.stringify(row.place_ids) }, row.id)
  scheduleSync()
  return row
}

export async function deleteList(id) {
  await db.place_lists.delete(id)
  await enqueue('place_list', 'upsert', { id, _deleted: true }, id)
  scheduleSync()
}

export async function togglePlaceInList(listId, placeId) {
  const list = await db.place_lists.get(listId)
  if (!list) return null
  const has = (list.place_ids || []).includes(placeId)
  return saveList({
    ...list,
    place_ids: has ? list.place_ids.filter((p) => p !== placeId) : [...(list.place_ids || []), placeId]
  })
}

// ---------------------------------------------------------------- categorias

export async function saveCategory(patch) {
  const now = nowISO()
  const existing = patch.id ? await db.place_categories.get(patch.id) : null
  const row = {
    id: patch.id || uid(),
    name: clean(patch.name) || 'Sem nome',
    icon: patch.icon || existing?.icon || 'star',
    color_light: patch.color_light || existing?.color_light || '#0d0d0f',
    color_dark: patch.color_dark || existing?.color_dark || '#f5f5f4',
    created_at: existing?.created_at || now,
    updated_at: now
  }
  await db.place_categories.put(row)
  await enqueue('place_category', 'upsert', row, row.id)
  scheduleSync()
  return row
}

/**
 * Apagar categoria NÃO apaga os lugares que a usavam.
 * Eles caem no visual genérico de "Outro" (`categoryInfo` faz a queda) e
 * continuam lá — perder trinta restaurantes por causa de uma etiqueta seria uma
 * troca péssima.
 */
export async function deleteCategory(id) {
  await db.place_categories.delete(id)
  await enqueue('place_category', 'upsert', { id, _deleted: true }, id)
  scheduleSync()
}

// ---------------------------------------------------------------- subtipos

export const allSubtypes = () => db.place_subtypes.toArray()

/**
 * Cria (ou renomeia) um subtipo dentro de uma categoria.
 *
 * O id vem de `subtypeId(categoria, nome)` e nao de `uid()`. Isso torna a
 * criacao IDEMPOTENTE por nome: escolher a sugestao "Sushi" duas vezes, ou
 * cria-la offline no celular e no PC, resolve na mesma linha em vez de encher a
 * lista de subtipos identicos que nenhum filtro conseguiria juntar depois.
 */
export async function saveSubtype({ category, name }) {
  const label = clean(name)
  if (!label) return null
  const id = subtypeId(category, label)
  if (!id) return null
  const now = nowISO()
  const existing = await db.place_subtypes.get(id)
  const row = {
    id,
    category: category || 'other',
    name: label,
    created_at: existing?.created_at || now,
    updated_at: now
  }
  await db.place_subtypes.put(row)
  await enqueue('place_subtype', 'upsert', row, row.id)
  scheduleSync()
  return row
}

/**
 * Apaga o subtipo. Os lugares que o usavam NAO somem nem mudam de categoria —
 * eles ficam apontando para um id sem linha, e `subtypeLabel` reconstroi o
 * rotulo a partir do proprio id. Perder um restaurante por causa de uma
 * etiqueta seria a mesma troca ruim que `deleteCategory` ja recusa fazer.
 */
export async function deleteSubtype(id) {
  await db.place_subtypes.delete(id)
  await enqueue('place_subtype', 'upsert', { id, _deleted: true }, id)
  scheduleSync()
}

// ---------------------------------------------------------------- conquistas

/**
 * Confere as conquistas e grava as que acabaram de cair.
 * Devolve só as NOVAS, para a tela celebrar uma vez — reavaliar não pode virar
 * uma chuva de toasts a cada visita à aba.
 */
export async function syncAchievements(hydrated) {
  const earned = earnedAchievements(hydrated)
  const already = new Set((await db.place_achievements.toArray()).map((a) => a.id))
  const fresh = earned.filter((id) => !already.has(id))
  if (fresh.length) {
    const now = nowISO()
    const rows = fresh.map((id) => ({ id, unlocked_at: now }))
    await db.place_achievements.bulkPut(rows)
    for (const r of rows) await enqueue('place_achievement', 'upsert', r, r.id)
    scheduleSync()
  }
  return { unlocked: earned, fresh }
}

// ---------------------------------------------------------------- importação

/** Importa lugares+visitas em lote (planilha ou backup). Uma escrita por linha, um item de outbox por linha. */
export async function importPlaces(entries) {
  for (const { place, visits } of entries) {
    await db.places.put(place)
    await enqueue('place', 'upsert', place, place.id)
    for (const v of visits || []) {
      await db.place_visits.put(v)
      await enqueue('place_visit', 'upsert', v, v.id)
    }
  }
  scheduleSync()
  return entries.length
}

// ------------------------------------------------- reparo das datas de visita

/** Dia (YYYY-MM-DD) de um ISO — comparar dias, e não instantes, é o que importa aqui. */
const dayOf = (iso) => String(iso || '').slice(0, 10)

/**
 * Quantas visitas precisam cair no mesmo dia para aquele dia ser considerado uma
 * IMPORTAÇÃO, e não um domingo movimentado. Cinco lugares visitados no mesmo dia
 * e cadastrados nesse mesmo dia já é raro; a planilha traz centenas.
 */
const BULK_DAY = 5

/**
 * As visitas que a importação empilhou no dia em que a planilha entrou.
 *
 * A planilha sem "Data Primeira Visita" não dizia quando se foi, e o importador
 * antigo carimbava o instante da importação em todas — o acervo inteiro virava
 * uma barra só no gráfico de ritmo e um "180 saídas hoje" nas estatísticas.
 *
 * O critério é o do artefato, não o do palpite: a visita aconteceu no MESMO dia
 * em que foi criada E naquele dia isso se repetiu dezenas de vezes. Uma visita
 * registrada hoje, à mão, num dia normal, não entra.
 */
export async function visitsToRedistribute() {
  const visits = await db.place_visits.toArray()
  const byDay = new Map()
  for (const v of visits) {
    if (!v.date || !v.created_at) continue
    if (dayOf(v.date) !== dayOf(v.created_at)) continue
    const k = dayOf(v.created_at)
    if (!byDay.has(k)) byDay.set(k, [])
    byDay.get(k).push(v)
  }
  const bulk = [...byDay.entries()].filter(([, list]) => list.length >= BULK_DAY)
  return {
    days: bulk.map(([day, list]) => ({ day, count: list.length })).sort((a, b) => a.day.localeCompare(b.day)),
    visits: bulk.flatMap(([, list]) => list)
  }
}

/**
 * Espalha essas visitas entre 01/01/2020 e hoje.
 *
 * É declaradamente uma reconstrução — as datas reais não existem em lugar
 * nenhum —, mas devolve ao histórico a FORMA de um histórico: um ritmo ao longo
 * dos anos em vez de um pico único. As visitas de um mesmo lugar são sorteadas
 * juntas e ordenadas, para "primeira" e "última visita" continuarem fazendo
 * sentido na ficha.
 */
export async function redistributeVisitDates() {
  const { visits } = await visitsToRedistribute()
  if (!visits.length) return 0

  const start = new Date(HISTORY_START).getTime()
  const now = Date.now()
  const byPlace = new Map()
  for (const v of visits) {
    if (!byPlace.has(v.place_id)) byPlace.set(v.place_id, [])
    byPlace.get(v.place_id).push(v)
  }

  const stamp = nowISO()
  for (const [, list] of byPlace) {
    const dates = list
      .map(() => start + Math.random() * (now - start))
      .sort((a, b) => a - b)
      .map((t) => new Date(t).toISOString())
    for (let i = 0; i < list.length; i++) {
      const row = { ...list[i], date: dates[i], updated_at: stamp }
      await db.place_visits.put(row)
      await enqueue('place_visit', 'upsert', row, row.id)
    }
  }
  scheduleSync()
  return visits.length
}

/** Apaga TUDO de Lugares (o botão destrutivo de Configurações). Não toca no Atlas Estudos. */
export async function clearAllPlaces() {
  const [places, visits, photos, lists] = await Promise.all([
    db.places.toArray(), db.place_visits.toArray(),
    db.place_photos.toArray(), db.place_lists.toArray()
  ])
  await db.transaction('rw', db.places, db.place_visits, db.place_photos, db.place_photo_blobs, async () => {
    await db.places.clear()
    await db.place_visits.clear()
    await db.place_photos.clear()
    await db.place_photo_blobs.clear()
  })
  for (const p of places) await enqueue('place', 'upsert', { id: p.id, _deleted: true }, p.id)
  for (const v of visits) await enqueue('place_visit', 'upsert', { id: v.id, _deleted: true }, v.id)
  for (const f of photos) await enqueue('place_photo', 'upsert', { id: f.id, _deleted: true }, f.id)
  for (const l of lists) await enqueue('place_list', 'upsert', { id: l.id, _deleted: true }, l.id)
  await db.place_lists.clear()
  scheduleSync()
  return places.length
}

// ---------------------------------------------------------------- sincronização

/**
 * Descida do servidor. Segue a ordem das dependências (lugar antes de visita e
 * foto) porque no D1 há FK: baixar uma visita cujo lugar ainda não chegou seria
 * um INSERT recusado.
 */
export async function pullPlaces() {
  if (!navigator.onLine) return { offline: true }

  // Sobe o que ficou para trás ANTES de baixar.
  //
  // Uma foto tirada offline só subia quando alguma outra escrita acontecesse
  // (era o `scheduleSync` de uma edição que arrastava a fila junto). Quem
  // fotografava offline e no dia seguinte só ABRIA o app nunca via a foto
  // aparecer no outro aparelho — o upload não tinha gatilho nenhum. Aqui ele
  // ganha o gatilho do boot e do "voltou a ter rede".
  await uploadPendingPhotos().catch(() => {})

  let data
  try {
    data = await api.getPlacesBundle()
  } catch (e) {
    return { pullFailed: true, error: e?.detail || e?.message || '' }
  }
  const {
    places = [], visits = [], photos = [], lists = [],
    categories = [], subtypes = [], achievements = []
  } = data || {}

  await db.transaction('rw',
    db.places, db.place_visits, db.place_photos, db.place_lists,
    db.place_categories, db.place_subtypes, db.place_achievements,
    async () => {
      for (const p of places) {
        const local = await db.places.get(p.id)
        if (!local || (local.updated_at || '') <= (p.updated_at || '')) await db.places.put(p)
      }
      for (const v of visits) {
        const local = await db.place_visits.get(v.id)
        if (!local || (local.updated_at || '') <= (v.updated_at || '')) await db.place_visits.put(v)
      }
      for (const f of photos) {
        const local = await db.place_photos.get(f.id)
        // `uploaded` é estado LOCAL (esta máquina já mandou os bytes?), não vem do
        // servidor: se a linha chegou de lá, os bytes estão no R2 por definição.
        if (!local || (local.updated_at || '') <= (f.updated_at || '')) {
          await db.place_photos.put({ ...f, uploaded: 1 })
        }
      }
      for (const l of lists) {
        const local = await db.place_lists.get(l.id)
        if (!local || (local.updated_at || '') <= (l.updated_at || '')) {
          await db.place_lists.put({ ...l, place_ids: parseIds(l.place_ids) })
        }
      }
      for (const c of categories) {
        const local = await db.place_categories.get(c.id)
        if (!local || (local.updated_at || '') <= (c.updated_at || '')) await db.place_categories.put(c)
      }
      for (const st of subtypes) {
        const local = await db.place_subtypes.get(st.id)
        if (!local || (local.updated_at || '') <= (st.updated_at || '')) await db.place_subtypes.put(st)
      }
      for (const a of achievements) await db.place_achievements.put(a)
    }
  )
  return {
    pulled: {
      places: places.length, visits: visits.length, photos: photos.length,
      lists: lists.length, categories: categories.length, subtypes: subtypes.length
    }
  }
}

function parseIds(raw) {
  if (Array.isArray(raw)) return raw
  try {
    const arr = JSON.parse(raw || '[]')
    return Array.isArray(arr) ? arr : []
  } catch { return [] }
}

/**
 * Sync agrupado (debounce de 1,2 s).
 *
 * Salvar um lugar com cinco fotos dispara seis escritas em sequência; sem o
 * agrupamento seriam seis flushes do outbox, seis rodadas de rede, com o
 * cadastro ainda aberto na tela. O outbox já é durável — atrasar um segundo não
 * arrisca nada.
 */
let syncTimer = null
export function scheduleSync(delay = 1200) {
  if (!navigator.onLine) return
  clearTimeout(syncTimer)
  syncTimer = setTimeout(() => {
    flushOutbox().catch(() => {})
    uploadPendingPhotos().catch(() => {})
  }, delay)
}

/** Sync completo de Lugares sob demanda (usado pelo botão de Configurações). */
export async function syncPlacesNow() {
  const push = await flushOutbox()
  const photos = await uploadPendingPhotos()
  const pull = await pullPlaces()
  return { ...push, photos, ...pull }
}
