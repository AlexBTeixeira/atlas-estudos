import { db, uid, nowISO } from '../../db/db.js'
import { api } from '../../api/client.js'

/**
 * Fotos dos lugares.
 *
 * No app nativo `savePhoto()` só devolvia a URI que o seletor de imagens tinha
 * dado — as fotos nunca eram guardadas, ficavam no sistema de arquivos do
 * telefone e o app guardava um caminho. Isso funcionava enquanto houvesse UM
 * aparelho e ele nunca fosse trocado.
 *
 * Aqui os bytes vão para o R2 (10 GB no plano gratuito, sem custo de saída) e o
 * banco guarda só a referência. O blob também fica no IndexedDB: é o que faz a
 * foto aparecer no instante em que é escolhida, continuar visível offline, e
 * sobreviver a um upload que falhou.
 *
 * Ordem deliberada: grava LOCAL primeiro, sobe depois (`uploadPendingPhotos`).
 * O contrário — esperar a rede para mostrar a foto — é exatamente o que o
 * local-first do Atlas existe para não fazer.
 */

/** Acima disto a foto é reduzida antes de guardar. 1600px cobre tela cheia em retina. */
const MAX_DIMENSION = 1600
const JPEG_QUALITY = 0.82

/**
 * Redimensiona e recomprime antes de guardar.
 *
 * Uma foto de celular moderno tem 4–8 MB. Trinta lugares com três fotos seriam
 * quase 1 GB indo para o R2 e para o IndexedDB — e o IndexedDB do Safari no iOS
 * despeja origens grandes. Depois disto, cada foto fica em ~200–400 KB, sem
 * diferença visível no tamanho em que ela é exibida.
 */
async function compress(file) {
  const bitmap = await createImageBitmap(file).catch(() => null)
  if (!bitmap) return file // formato exótico (HEIC sem suporte): guarda como veio
  const scale = Math.min(1, MAX_DIMENSION / Math.max(bitmap.width, bitmap.height))
  const w = Math.round(bitmap.width * scale)
  const h = Math.round(bitmap.height * scale)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  canvas.getContext('2d').drawImage(bitmap, 0, 0, w, h)
  bitmap.close?.()
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY))
  return blob || file
}

/**
 * Adiciona fotos a um lugar (e, opcionalmente, a uma visita específica).
 * Devolve as linhas criadas para a tela já mostrar as miniaturas.
 */
export async function addPhotos(placeId, visitId, files) {
  const rows = []
  for (const file of files) {
    if (!file || !file.type?.startsWith('image/')) continue
    const blob = await compress(file)
    const now = nowISO()
    const row = {
      id: uid(),
      place_id: placeId,
      visit_id: visitId || null,
      content_type: blob.type || 'image/jpeg',
      bytes: blob.size,
      uploaded: 0,
      created_at: now,
      updated_at: now
    }
    await db.place_photo_blobs.put({ id: row.id, blob })
    await db.place_photos.put(row)
    rows.push(row)
  }
  uploadPendingPhotos().catch(() => {})
  return rows
}

/**
 * Traz uma foto que vive numa URL (as do Google Maps, via proxy do Worker) para
 * dentro do acervo. Sem isto, o lugar importado do Google ficaria com fotos que
 * dependem de uma chave de API e de um serviço de terceiros para sempre.
 */
export async function addPhotoFromUrl(placeId, url) {
  const res = await fetch(url)
  if (!res.ok) throw new Error('Falha ao baixar a foto')
  const blob = await res.blob()
  const file = new File([blob], 'google.jpg', { type: blob.type || 'image/jpeg' })
  const [row] = await addPhotos(placeId, null, [file])
  return row
}

/**
 * Sobe ao R2 tudo que ainda não subiu.
 *
 * Roda em série de propósito: são requisições grandes e o objetivo aqui não é
 * ser rápido, é não competir por banda com o que a pessoa está fazendo na tela.
 *
 * A distinção entre os dois tipos de falha é o que faz a fila andar. Antes,
 * QUALQUER erro interrompia o lote — bastava a primeira foto ser recusada por
 * mérito (formato não aceito, grande demais, token inválido) para as outras
 * nove nunca subirem, em nenhuma tentativa futura. Agora:
 *
 *   - rede caiu / servidor fora / 5xx / 429 → para o lote e tenta tudo depois
 *     (insistir gasta bateria e não resolve);
 *   - 4xx de mérito → marca ESTA foto com o motivo e SEGUE para a próxima
 *     (a recusa é dela, não da fila).
 */
let uploading = false
export async function uploadPendingPhotos() {
  if (uploading || !navigator.onLine) return { sent: 0, failed: 0 }
  uploading = true
  let sent = 0
  let failed = 0
  try {
    const pending = await db.place_photos.where('uploaded').equals(0).toArray()
    for (const row of pending) {
      const local = await db.place_photo_blobs.get(row.id)
      if (!local?.blob) {
        // Linha sem bytes locais: veio do servidor (já está no R2) ou o blob se
        // perdeu numa limpeza do navegador. Marcar como enviada evita que a fila
        // fique tentando para sempre uma foto que ninguém tem mais.
        await db.place_photos.update(row.id, { uploaded: 1 })
        continue
      }
      try {
        await api.uploadPlacePhoto(row, local.blob)
        await db.place_photos.update(row.id, { uploaded: 1, upload_error: null })
        sent++
      } catch (e) {
        const status = e?.status || 0
        // Sem status = `fetch` estourou (TypeError): rede, não recusa.
        const transient = !status || status >= 500 || status === 429 || status === 408
        if (transient) break
        await db.place_photos.update(row.id, {
          upload_error: e?.detail || e?.message || 'Recusada pelo servidor',
          upload_status: status
        })
        failed++
      }
    }
  } finally {
    uploading = false
  }
  return { sent, failed }
}

/** Fotos que o servidor recusou por mérito — a lista aparece em Configurações. */
export async function photosRejected() {
  const rows = await db.place_photos.where('uploaded').equals(0).toArray()
  return rows.filter((r) => r.upload_error)
}

/**
 * Reenfileira as recusadas (limpa o motivo e tenta de novo).
 * Existe porque quase toda recusa é de configuração — token errado, R2 não
 * criado — e ela deixa de valer no instante em que a configuração é corrigida.
 */
export async function retryRejectedPhotos() {
  const rows = await photosRejected()
  for (const r of rows) await db.place_photos.update(r.id, { upload_error: null, upload_status: null })
  return uploadPendingPhotos()
}

/**
 * URL para exibir uma foto.
 *
 * Prefere o blob local (instantaneo, funciona offline); sem ele, cai no Worker,
 * que le do R2 — e ai a autenticacao vai pelo COOKIE `atlas_token`, porque uma
 * tag `<img>` nao manda cabecalho `Authorization` nenhum (ver `syncTokenCookie`
 * em api/client.js). Era isto que fazia toda foto vinda do R2 dar 401.
 *
 * As object URLs sao cacheadas por id: recria-las a cada render vazaria memoria
 * a cada rolagem da galeria.
 */
const urlCache = new Map()

/** URL remota (Worker -> R2). Unico ponto que conhece a rota da foto. */
export const remotePhotoUrl = (id) => `/api/places/photos/${id}`

/**
 * Versao SINCRONA — devolve so o que ja esta resolvido.
 *
 * Devolve a object URL local se ela ja estiver no cache; senao, a remota. O
 * cuidado que importa e que ela NAO cacheia a remota: a versao anterior fazia
 * isso e, como a leitura do blob terminava depois do render sem avisar o React,
 * a miniatura ficava presa na URL remota para sempre. Quem precisa da foto
 * certa usa `usePhotoUrl` / `photoUrlAsync`.
 */
export function photoUrl(photo) {
  if (!photo) return null
  const id = typeof photo === 'string' ? photo : photo.id
  return urlCache.get(id) || remotePhotoUrl(id)
}

/**
 * Versao assincrona: garante o blob local antes de devolver — sem o pisca-pisca
 * de trocar o `src` no meio do caminho.
 */
export async function photoUrlAsync(photoId) {
  if (!photoId) return null
  const cached = urlCache.get(photoId)
  if (cached) return cached
  const row = await db.place_photo_blobs.get(photoId)
  if (row?.blob) {
    const url = URL.createObjectURL(row.blob)
    urlCache.set(photoId, url)
    return url
  }
  return remotePhotoUrl(photoId)
}

/**
 * Esquece a object URL de uma foto e devolve a memoria ao navegador.
 * Chamado ao excluir: sem isso, a URL de um blob ja apagado continuaria no
 * cache e a miniatura podia reaparecer numa remontagem.
 */
export function forgetPhotoUrl(photoId) {
  const url = urlCache.get(photoId)
  if (url && url.startsWith('blob:')) URL.revokeObjectURL(url)
  urlCache.delete(photoId)
}

/** Quantos bytes as fotos ocupam localmente — aparece em Configurações. */
export async function photoStorageUsage() {
  const rows = await db.place_photos.toArray()
  const total = rows.reduce((s, r) => s + (r.bytes || 0), 0)
  const pending = rows.filter((r) => !r.uploaded).length
  return { count: rows.length, bytes: total, pending }
}

export function formatBytes(bytes) {
  if (!bytes) return '0 KB'
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
