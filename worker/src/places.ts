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
 * Cidade presumida quando o endereço não diz qual é.
 *
 * A planilha de origem tem dezenas de linhas como "Av. Goethe, 80" — endereço
 * de quem mora na cidade e não escreve o óbvio. Sem essa dica o Nominatim
 * procura no Brasil inteiro e devolve uma rua homônima em outro estado, ou
 * nada. É a ÚLTIMA tentativa, nunca a primeira: endereço que já diz a cidade
 * não é tocado.
 */
const DEFAULT_CITY_HINT = 'Porto Alegre, RS'

const UF_RE = /\b(AC|AL|AP|AM|BA|CE|DF|ES|GO|MA|MT|MS|MG|PA|PB|PR|PE|PI|RJ|RN|RS|RO|RR|SC|SP|SE|TO)\b/i

/**
 * Palavras de COMPLEMENTO — a causa mais boba de endereço que "não pega".
 * "Rua Padre Chagas, 240, sala 302" não existe para o Nominatim, que indexa
 * logradouro e número; a sala é informação de porta para dentro.
 */
const COMPLEMENT = 'apto|apart(?:amento)?|apt|ap|sala|salas|sl|conj(?:unto)?|bloco|bl|andar|loja|lj|lote|box|quiosque|torre|unidade|piso|sobreloja|cobertura|fundos|galeria|quadra|qd'

/** Começos de logradouro — usado para reconhecer onde o endereço de fato começa. */
const STREET_RE = /^(av|avenida|r|rua|rod|rodovia|estrada|est|travessa|tv|alameda|al|pra[çc]a|largo|beco|via|q|quadra)\b/i

const tidy = (s: string) =>
  s.replace(/\s+/g, ' ')
    .replace(/\s*,\s*/g, ', ')
    .replace(/(?:,\s*){2,}/g, ', ')
    .replace(/^[\s,;.-]+|[\s,;.-]+$/g, '')
    .trim()

/** Tira parênteses, CEP, "s/n" e os trechos de complemento. */
function stripNoise(address: string) {
  const segRe = new RegExp(`^\\s*(?:${COMPLEMENT})\\b`, 'i')
  const inlineRe = new RegExp(`\\b(?:${COMPLEMENT})\\b\\s*\\.?\\s*[\\w°ºª/-]*`, 'gi')
  return tidy(
    address
      .replace(/\([^)]*\)/g, ' ')
      .replace(/\b\d{5}-?\d{3}\b/g, ' ')       // CEP: a base brasileira do OSM cobre mal
      .split(',')
      .filter((seg) => !segRe.test(seg))
      .join(',')
      .replace(inlineRe, ' ')
      .replace(/\bs\/?\s?n\b\.?/gi, ' ')
  )
}

/**
 * As tentativas, da mais fiel à mais genérica.
 *
 * Uma consulta só era o que fazia um endereço perfeitamente legível voltar
 * vazio: bastava um "sala 302", um "(esquina com…)" ou a cidade não escrita.
 * Cada variante é uma pergunta diferente sobre o mesmo endereço, e a primeira
 * que responde encerra a busca — a chamada extra só existe para o que ia
 * falhar de qualquer jeito.
 */
export function addressVariants(address: string): string[] {
  const out: string[] = []
  const push = (raw?: string | null) => {
    const v = tidy(String(raw || ''))
    if (v.length < 5) return
    if (out.some((x) => normalizeQuery(x) === normalizeQuery(v))) return
    out.push(v)
  }

  push(address)
  const clean = stripNoise(address)
  push(clean)

  const segs = clean.split(',').map((s) => s.trim()).filter(Boolean)

  // "Shopping Iguatemi - Av. João Wallig, 1800": o nome do estabelecimento antes
  // do travessão não é endereço, e é ele que faz o geocodificador desistir de uma
  // linha em que a rua está escrita corretamente ao lado.
  const dash = (segs[0] || '').match(/^(.+?)\s+-\s+(.+)$/)
  if (dash && STREET_RE.test(dash[2].trim())) {
    push([dash[2].trim(), ...segs.slice(1)].join(', '))
  }
  if (segs.length > 2) {
    // Trabalha com ÍNDICES, e não com os textos: em "Rua X, 1800, Porto Alegre"
    // o número também é uma das duas últimas partes, e juntar as duas listas
    // pelo valor produzia "Rua X, 1800, 1800, Porto Alegre".
    const numIdx = segs.findIndex((s, i) => i > 0 && /^\d/.test(s))
    const keep = [...new Set([0, ...(numIdx > 0 ? [numIdx] : []), segs.length - 2, segs.length - 1])]
      .filter((i) => i > -1)
      .sort((a, b) => a - b)
    push(keep.map((i) => segs[i]).join(', '))                      // rua, número, cidade, UF
    push(keep.filter((i) => i !== numIdx).map((i) => segs[i]).join(', ')) // sem o número
  }

  // Sem UF em lugar nenhum, é quase certo que falta a cidade.
  if (!UF_RE.test(clean) && segs.length) {
    push(`${segs.slice(0, 2).join(', ')}, ${DEFAULT_CITY_HINT}`)
    push(`${segs[0]}, ${DEFAULT_CITY_HINT}`)
  }

  return out.slice(0, 5)
}

/** Uma consulta ao Nominatim. `null` quando não encontra. */
async function askNominatim(query: string) {
  const url = new URL('https://nominatim.openstreetmap.org/search')
  url.searchParams.set('q', query)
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
  if (!first) return null
  const lat = Number(first.lat)
  const lng = Number(first.lon)
  return isFinite(lat) && isFinite(lng) ? { lat, lng, label: String(first.display_name || '') } : null
}

const cacheGet = (env: PlacesEnv, q: string) =>
  env.DB.prepare('SELECT lat, lng FROM place_geocode_cache WHERE q = ?').bind(q).first() as Promise<any>

const cachePut = (env: PlacesEnv, q: string, lat: number | null, lng: number | null) =>
  env.DB.prepare(
    'INSERT INTO place_geocode_cache (q, lat, lng, created_at) VALUES (?,?,?,?) ON CONFLICT(q) DO UPDATE SET lat=excluded.lat, lng=excluded.lng'
  ).bind(q, lat, lng, new Date().toISOString()).run()

/**
 * Endereço → coordenadas, com cache no D1 e várias tentativas.
 *
 * Substitui `Location.geocodeAsync` do Expo, que além de nativo NEM EXISTE na
 * web — este caminho teria que ser construído em qualquer cenário de migração.
 *
 * O cache guarda cada VARIANTE tentada, e não só o endereço original: dois
 * lugares no mesmo prédio, escritos de formas diferentes, colapsam na mesma
 * pergunta e o segundo sai de graça.
 */
export async function geocode(env: PlacesEnv, address: string) {
  const q = normalizeQuery(address)
  if (!q) return { lat: null, lng: null }

  const cached = await cacheGet(env, q)
  if (cached && cached.lat != null) return { lat: cached.lat, lng: cached.lng, cached: true }
  // O vazio também é guardado (ver o fim da função) para uma reimportação da
  // mesma planilha não repetir a varredura inteira.
  if (cached) return { lat: null, lng: null, cached: true, tried: 0 }

  const variants = addressVariants(address)
  let tried = 0
  for (const variant of variants) {
    const key = normalizeQuery(variant)
    const hit = key === q ? null : await cacheGet(env, key)
    if (hit && hit.lat != null) {
      await cachePut(env, q, hit.lat, hit.lng)
      return { lat: hit.lat, lng: hit.lng, cached: true, matched: variant }
    }
    if (hit) continue // esta variante já foi perguntada e não existe

    // A política de uso do Nominatim pede no máximo uma consulta por segundo.
    if (tried > 0) await new Promise((r) => setTimeout(r, 1100))
    tried++
    const found = await askNominatim(variant)
    await cachePut(env, key, found?.lat ?? null, found?.lng ?? null)
    if (found) {
      if (key !== q) await cachePut(env, q, found.lat, found.lng)
      return { lat: found.lat, lng: found.lng, matched: variant, label: found.label, tried }
    }
  }

  // Guarda o vazio: sem isso, um endereço que o Nominatim não conhece seria
  // re-perguntado — agora com cinco chamadas — a cada importação da planilha.
  await cachePut(env, q, null, null)
  return { lat: null, lng: null, tried, variants }
}

/**
 * Coordenada → endereço. É o que fecha o caminho de "marcar no mapa": quem
 * arrastou o pino até a porta do lugar não deveria ter que digitar a rua que o
 * mapa já sabe.
 *
 * Não é cacheado de propósito — não há duas pessoas clicando no mesmo pixel, e
 * um cache por coordenada só encheria a tabela.
 */
export async function reverseGeocode(env: PlacesEnv, lat: number, lng: number) {
  const url = new URL('https://nominatim.openstreetmap.org/reverse')
  url.searchParams.set('lat', String(lat))
  url.searchParams.set('lon', String(lng))
  url.searchParams.set('format', 'jsonv2')
  url.searchParams.set('accept-language', 'pt-BR')
  url.searchParams.set('zoom', '18')

  const res = await fetch(url.toString(), {
    headers: { 'User-Agent': USER_AGENT, 'Accept': 'application/json' }
  })
  if (!res.ok) throw new Error(`Nominatim ${res.status}`)
  const j: any = await res.json()
  const a = j?.address || {}
  // Monta o endereço na ordem em que se escreve em português, e não o
  // `display_name` do OSM, que vem com CEP, país e microrregião.
  const street = [a.road || a.pedestrian || a.footway, a.house_number].filter(Boolean).join(', ')
  const parts = [
    street,
    a.suburb || a.neighbourhood || a.city_district,
    a.city || a.town || a.village || a.municipality,
    a.state
  ].filter(Boolean)
  return { address: tidy(parts.join(', ')), display: String(j?.display_name || '') }
}

/**
 * Busca no Google Places (API "New", `places:searchText`).
 *
 * A API antiga (`maps/api/place/textsearch`) que o app nativo usava está em
 * descontinuação; uma chave criada hoje já vem para esta. O `fieldMask` é
 * obrigatório e é ELE quem define a conta: a busca é cobrada pelo campo mais
 * caro que você pediu.
 *
 * Por isso `places.rating` e `places.userRatingCount` NÃO estão aqui. Eles são
 * campos do SKU Enterprise, e pedi-los movia toda busca de "Text Search Pro"
 * (5.000 chamadas grátis por mês) para "Text Search Enterprise" (1.000) — cinco
 * vezes menos folga para exibir uma nota do Google que não é a sua e que não
 * entra no cadastro. Nome e endereço são o que esta tela existe para trazer.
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
        'places.location', 'places.photos'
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
      throw userError(
        'A "Places API (New)" não está habilitada no projeto do Google Cloud. ' +
        'Ative places.googleapis.com (a "Places API" antiga é outro produto e não serve) e espere uns minutos.',
        400
      )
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
