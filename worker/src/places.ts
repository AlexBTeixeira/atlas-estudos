/**
 * Lugares — serviços externos proxiados pelo Worker.
 *
 * Duas coisas moram aqui porque NÃO PODEM morar no cliente:
 *
 * 1. `geocode` (Nominatim/OSM): a política de uso exige um User-Agent que
 *    identifique a aplicação, e o navegador proíbe definir esse cabeçalho. Além
 *    disso o resultado é cacheado no D1, então o mesmo endereço custa uma
 *    chamada para todos os dispositivos, não uma por navegador.
 *
 * 2. `googleSearch` (Google Places): a chave é Worker Secret. No app nativo ela
 *    ia dentro do bundle do APK — qualquer pessoa com o arquivo tinha a chave, e
 *    é exatamente o que a regra de segredos do Atlas existe para impedir.
 */

export interface PlacesEnv {
  DB: D1Database
  PHOTOS?: R2Bucket
  GOOGLE_MAPS_API_KEY?: string
  APP_ORIGIN?: string
}

/** Identifica o app ao Nominatim, como a política de uso pede. */
const USER_AGENT = 'AtlasEstudos/1.0 (hub pessoal; uso individual)'

const normalizeQuery = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ')

/**
 * Endereço → coordenadas, com cache no D1.
 *
 * Substitui `Location.geocodeAsync` do Expo, que além de nativo NEM EXISTE na
 * web — este caminho teria que ser construído em qualquer cenário de migração.
 */
export async function geocode(env: PlacesEnv, address: string) {
  const q = normalizeQuery(address)
  if (!q) return { lat: null, lng: null }

  const cached: any = await env.DB
    .prepare('SELECT lat, lng FROM place_geocode_cache WHERE q = ?')
    .bind(q).first()
  if (cached) return { lat: cached.lat, lng: cached.lng, cached: true }

  const url = new URL('https://nominatim.openstreetmap.org/search')
  url.searchParams.set('q', address)
  url.searchParams.set('format', 'json')
  url.searchParams.set('limit', '1')
  // Viés para o Brasil: a base é de lugares brasileiros e "Rua da Praia" existe
  // em meio mundo. Não é uma trava — o Nominatim ainda devolve o de fora se for
  // o único resultado.
  url.searchParams.set('countrycodes', 'br')
  url.searchParams.set('accept-language', 'pt-BR')

  const res = await fetch(url.toString(), {
    headers: { 'User-Agent': USER_AGENT, 'Accept': 'application/json' }
  })
  if (!res.ok) throw new Error(`Nominatim ${res.status}`)
  const results: any = await res.json()
  const first = Array.isArray(results) ? results[0] : null
  const lat = first ? Number(first.lat) : null
  const lng = first ? Number(first.lon) : null

  // Guarda até o resultado VAZIO: sem isso, um endereço que o Nominatim não
  // conhece seria re-perguntado a cada importação da mesma planilha.
  await env.DB.prepare(
    'INSERT INTO place_geocode_cache (q, lat, lng, created_at) VALUES (?,?,?,?) ON CONFLICT(q) DO UPDATE SET lat=excluded.lat, lng=excluded.lng'
  ).bind(q, lat, lng, new Date().toISOString()).run()

  return { lat, lng }
}

/**
 * Busca no Google Places (API "New", `places:searchText`).
 *
 * A API antiga (`maps/api/place/textsearch`) que o app nativo usava está em
 * descontinuação; uma chave criada hoje já vem para esta. O `fieldMask` é
 * obrigatório e também é o que segura o custo: pedir menos campos custa menos.
 */
export async function googleSearch(env: PlacesEnv, query: string, near?: { lat: number; lng: number }) {
  const key = env.GOOGLE_MAPS_API_KEY
  if (!key) {
    throw userError('A busca do Google Maps não está configurada. Defina o segredo GOOGLE_MAPS_API_KEY no Worker.', 400)
  }
  const body: any = {
    textQuery: query,
    languageCode: 'pt-BR',
    regionCode: 'BR',
    maxResultCount: 12
  }
  if (near) {
    body.locationBias = {
      circle: { center: { latitude: near.lat, longitude: near.lng }, radius: 20000 }
    }
  }

  const res = await fetch('https://places.googleapis.com/v1/places:searchText', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': key,
      'X-Goog-FieldMask': [
        'places.id', 'places.displayName', 'places.formattedAddress',
        'places.location', 'places.rating', 'places.userRatingCount', 'places.photos'
      ].join(',')
    },
    body: JSON.stringify(body)
  })

  const json: any = await res.json().catch(() => null)
  if (!res.ok) {
    const msg = String(json?.error?.message || '')
    // Traduz os erros que a pessoa consegue RESOLVER; o resto vira genérico e o
    // detalhe fica no log do Worker.
    if (/API key not valid|API_KEY_INVALID/i.test(msg)) {
      throw userError('A chave do Google Maps é inválida. Verifique o segredo GOOGLE_MAPS_API_KEY.', 400)
    }
    if (/not been used|is disabled|SERVICE_DISABLED/i.test(msg)) {
      throw userError('A "Places API (New)" não está habilitada no projeto do Google Cloud. Habilite e tente de novo.', 400)
    }
    if (res.status === 429 || /quota|RESOURCE_EXHAUSTED/i.test(msg)) {
      throw userError('A cota da API do Google Maps se esgotou por agora.', 429)
    }
    if (res.status === 403) {
      throw userError('O Google recusou a busca (restrição da chave ou faturamento desativado).', 400)
    }
    console.error('Google Places error:', res.status, msg)
    throw userError('Não foi possível buscar no Google Maps agora.', 502)
  }

  const places = Array.isArray(json?.places) ? json.places : []
  return places
    .map((p: any) => ({
      placeId: p.id,
      name: p.displayName?.text || '',
      address: p.formattedAddress || '',
      lat: p.location?.latitude ?? null,
      lng: p.location?.longitude ?? null,
      rating: typeof p.rating === 'number' ? p.rating : null,
      userRatings: typeof p.userRatingCount === 'number' ? p.userRatingCount : null,
      // Nome do recurso da foto; o cliente pede os bytes em /places/google-photo.
      photos: (Array.isArray(p.photos) ? p.photos : []).slice(0, 5).map((ph: any) => ph.name).filter(Boolean)
    }))
    .filter((p: any) => p.name && p.lat != null && p.lng != null)
}

/**
 * Bytes de uma foto do Google. Passa pelo Worker (e não por URL direta na tag
 * `<img>`) porque a URL da foto carrega a chave da API — pôr isso no HTML seria
 * publicar o segredo.
 */
export async function googlePhoto(env: PlacesEnv, name: string, maxWidth = 1200): Promise<Response> {
  const key = env.GOOGLE_MAPS_API_KEY
  if (!key) return new Response('Busca do Google não configurada.', { status: 400 })
  // `name` vem como "places/XXX/photos/YYY" — é um identificador do Google, não
  // um caminho nosso; barrar travessia mesmo assim é barato.
  if (!/^places\/[\w-]+\/photos\/[\w-]+$/.test(name)) {
    return new Response('Referência de foto inválida.', { status: 400 })
  }
  const url = `https://places.googleapis.com/v1/${name}/media?maxWidthPx=${maxWidth}&key=${encodeURIComponent(key)}`
  const res = await fetch(url, { redirect: 'follow' })
  if (!res.ok) return new Response('Foto indisponível.', { status: 502 })
  return new Response(res.body, {
    status: 200,
    headers: {
      'Content-Type': res.headers.get('Content-Type') || 'image/jpeg',
      'Cache-Control': 'private, max-age=86400'
    }
  })
}

/** Erro cuja mensagem PODE ir ao cliente (é acionável por quem configura o app). */
export function userError(message: string, status = 400) {
  const e: any = new Error(message)
  e.userMessage = message
  e.status = status
  return e
}

// ---------------------------------------------------------------- fotos (R2)

/** Chave do objeto no bucket. Inclui o lugar para o prefixo servir de "pasta". */
export const photoKey = (placeId: string, photoId: string) => `places/${placeId}/${photoId}`

/** Aceita só o que o app produz — o compressor do cliente sempre gera JPEG. */
const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'])
/** Teto por foto. O cliente já reduz para ~400 KB; 12 MB é folga para o inesperado. */
const MAX_PHOTO_BYTES = 12 * 1024 * 1024

export async function putPhoto(
  env: PlacesEnv,
  { id, placeId, visitId, contentType, body, size }:
  { id: string; placeId: string; visitId: string | null; contentType: string; body: ReadableStream | ArrayBuffer; size: number }
) {
  if (!env.PHOTOS) {
    throw userError('O armazenamento de fotos (R2) não está configurado neste Worker.', 501)
  }
  if (!ALLOWED_TYPES.has(contentType)) {
    throw userError('Formato de imagem não aceito.', 415)
  }
  if (size > MAX_PHOTO_BYTES) {
    throw userError('A foto é grande demais.', 413)
  }
  await env.PHOTOS.put(photoKey(placeId, id), body, {
    httpMetadata: { contentType, cacheControl: 'private, max-age=31536000' }
  })
  const now = new Date().toISOString()
  await env.DB.prepare(
    `INSERT INTO place_photos (id, place_id, visit_id, content_type, bytes, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET place_id=excluded.place_id, visit_id=excluded.visit_id,
       content_type=excluded.content_type, bytes=excluded.bytes, updated_at=excluded.updated_at`
  ).bind(id, placeId, visitId, contentType, size, now, now).run()
  return { id, ok: true }
}

export async function getPhoto(env: PlacesEnv, id: string): Promise<Response> {
  if (!env.PHOTOS) return new Response('Armazenamento de fotos não configurado.', { status: 501 })
  const row: any = await env.DB.prepare('SELECT place_id, content_type FROM place_photos WHERE id = ?').bind(id).first()
  if (!row) return new Response('Foto não encontrada.', { status: 404 })
  const obj = await env.PHOTOS.get(photoKey(row.place_id, id))
  if (!obj) return new Response('Foto não encontrada.', { status: 404 })
  return new Response(obj.body, {
    headers: {
      'Content-Type': row.content_type || 'image/jpeg',
      'Cache-Control': 'private, max-age=31536000',
      'ETag': obj.httpEtag
    }
  })
}

/**
 * Remove a foto do R2 e do D1.
 *
 * O objeto no R2 NÃO cai junto com o lugar por FK — só o metadado cai. Sem
 * apagar aqui, cada foto excluída ficaria ocupando o bucket para sempre.
 */
export async function deletePhoto(env: PlacesEnv, id: string) {
  const row: any = await env.DB.prepare('SELECT place_id FROM place_photos WHERE id = ?').bind(id).first()
  if (row && env.PHOTOS) {
    await env.PHOTOS.delete(photoKey(row.place_id, id)).catch(() => {})
  }
  await env.DB.prepare('DELETE FROM place_photos WHERE id = ?').bind(id).run()
  return { ok: true }
}
