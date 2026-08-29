/**
 * Cidades do mapa.
 *
 * O mapa nascia sempre no mesmo enquadramento e, com lugares de viagem no
 * acervo, "enquadrar tudo" abria o Brasil inteiro para mostrar dois pins em
 * Floripa e quarenta em Porto Alegre. A cidade passa a ser um recorte.
 *
 * A cidade de um lugar é deduzida da COORDENADA, comparando com este catálogo —
 * e não de um campo que alguém teria de preencher. Isso é deliberado: funciona
 * sobre todos os lugares que já existem, hoje, sem backfill e sem obrigar
 * ninguém a reabrir cadastro nenhum. `places.city` existe como escape para o
 * caso raro do lugar sem coordenada.
 *
 * O raio é generoso porque ele delimita uma REGIÃO METROPOLITANA, não o
 * município: quem cadastra um restaurante em Canoas espera vê-lo ao olhar
 * Porto Alegre, não numa cidade separada com um pin só.
 */

/** Porto Alegre é o default em todo lugar — é onde está a maior parte do acervo. */
export const DEFAULT_CITY = 'porto-alegre'

export const CITIES = [
  { id: 'porto-alegre',   name: 'Porto Alegre',   uf: 'RS', lat: -30.0346, lng: -51.2177, zoom: 12, radiusKm: 45 },
  { id: 'gramado',        name: 'Gramado',        uf: 'RS', lat: -29.3788, lng: -50.8737, zoom: 13, radiusKm: 25 },
  { id: 'canela',         name: 'Canela',         uf: 'RS', lat: -29.3628, lng: -50.8119, zoom: 13, radiusKm: 20 },
  { id: 'caxias-do-sul',  name: 'Caxias do Sul',  uf: 'RS', lat: -29.1685, lng: -51.1796, zoom: 12, radiusKm: 30 },
  { id: 'bento-goncalves', name: 'Bento Gonçalves', uf: 'RS', lat: -29.1662, lng: -51.5165, zoom: 13, radiusKm: 25 },
  { id: 'pelotas',        name: 'Pelotas',        uf: 'RS', lat: -31.7654, lng: -52.3376, zoom: 12, radiusKm: 30 },
  { id: 'santa-maria',    name: 'Santa Maria',    uf: 'RS', lat: -29.6842, lng: -53.8069, zoom: 12, radiusKm: 30 },
  { id: 'torres',         name: 'Torres',         uf: 'RS', lat: -29.3353, lng: -49.7269, zoom: 13, radiusKm: 20 },
  { id: 'capao-da-canoa', name: 'Capão da Canoa', uf: 'RS', lat: -29.7455, lng: -50.0094, zoom: 13, radiusKm: 20 },
  { id: 'florianopolis',  name: 'Florianópolis',  uf: 'SC', lat: -27.5949, lng: -48.5482, zoom: 12, radiusKm: 45 },
  { id: 'balneario-camboriu', name: 'Balneário Camboriú', uf: 'SC', lat: -26.9906, lng: -48.6349, zoom: 13, radiusKm: 25 },
  { id: 'curitiba',       name: 'Curitiba',       uf: 'PR', lat: -25.4284, lng: -49.2733, zoom: 12, radiusKm: 40 },
  { id: 'sao-paulo',      name: 'São Paulo',      uf: 'SP', lat: -23.5505, lng: -46.6333, zoom: 11, radiusKm: 60 },
  { id: 'rio-de-janeiro', name: 'Rio de Janeiro', uf: 'RJ', lat: -22.9068, lng: -43.1729, zoom: 11, radiusKm: 50 },
  { id: 'belo-horizonte', name: 'Belo Horizonte', uf: 'MG', lat: -19.9167, lng: -43.9345, zoom: 12, radiusKm: 45 },
  { id: 'brasilia',       name: 'Brasília',       uf: 'DF', lat: -15.7939, lng: -47.8828, zoom: 11, radiusKm: 50 },
  { id: 'salvador',       name: 'Salvador',       uf: 'BA', lat: -12.9777, lng: -38.5016, zoom: 12, radiusKm: 45 },
  { id: 'recife',         name: 'Recife',         uf: 'PE', lat: -8.0476,  lng: -34.8770, zoom: 12, radiusKm: 40 },
  { id: 'fortaleza',      name: 'Fortaleza',      uf: 'CE', lat: -3.7319,  lng: -38.5267, zoom: 12, radiusKm: 40 },
  { id: 'buenos-aires',   name: 'Buenos Aires',   uf: 'AR', lat: -34.6037, lng: -58.3816, zoom: 12, radiusKm: 50 },
  { id: 'montevideu',     name: 'Montevidéu',     uf: 'UY', lat: -34.9011, lng: -56.1645, zoom: 12, radiusKm: 40 }
]

export const CITY_BY_ID = new Map(CITIES.map((c) => [c.id, c]))
export const getCity = (id) => CITY_BY_ID.get(id) || CITY_BY_ID.get(DEFAULT_CITY)

/** Pseudo-cidade "ver tudo": o mapa volta a enquadrar o acervo inteiro. */
export const ALL_CITIES = 'todas'

const R_EARTH = 6371

/** Distância em km entre dois pontos (mesma haversine de lib/distance.js). */
function distanceKm(aLat, aLng, bLat, bLng) {
  const toRad = (d) => (d * Math.PI) / 180
  const dLat = toRad(bLat - aLat)
  const dLng = toRad(bLng - aLng)
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2
  return 2 * R_EARTH * Math.asin(Math.sqrt(s))
}

/**
 * A qual cidade do catálogo este lugar pertence — a MAIS PRÓXIMA cujo raio o
 * contém. "Mais próxima" e não "a primeira que serve" porque os raios de
 * Gramado e Canela se sobrepõem, e um lugar em Canela deve contar como Canela.
 *
 * Devolve `null` para o que não cai em nenhuma: uma viagem à Europa não vira
 * "Porto Alegre" só porque é a única cidade da lista.
 */
export function cityOfPlace(place) {
  const lat = place?.lat
  const lng = place?.lng
  if (lat == null || lng == null) {
    // Sem coordenada, resta o campo explícito (preenchido à mão na edição).
    const declared = String(place?.city || '').trim()
    return declared && CITY_BY_ID.has(declared) ? declared : null
  }
  let best = null
  let bestDist = Infinity
  for (const c of CITIES) {
    const d = distanceKm(lat, lng, c.lat, c.lng)
    if (d <= c.radiusKm && d < bestDist) {
      best = c.id
      bestDist = d
    }
  }
  return best
}

/**
 * Cidades a oferecer no seletor: "Todas", Porto Alegre (SEMPRE, mesmo sem
 * nenhum pin — é o default e sumir dele confundiria), e as demais que têm ao
 * menos um lugar. Oferecer as 21 do catálogo sem lugar nenhum seria um seletor
 * que quase todo item leva a um mapa vazio.
 */
export function citiesInUse(places) {
  const counts = new Map()
  let unplaced = 0
  for (const p of places || []) {
    const id = cityOfPlace(p)
    if (id) counts.set(id, (counts.get(id) || 0) + 1)
    else if (p?.lat != null) unplaced++
  }
  const listed = CITIES
    .filter((c) => counts.has(c.id) || c.id === DEFAULT_CITY)
    .map((c) => ({ ...c, count: counts.get(c.id) || 0 }))
    .sort((a, b) => {
      if (a.id === DEFAULT_CITY) return -1
      if (b.id === DEFAULT_CITY) return 1
      return b.count - a.count || a.name.localeCompare(b.name, 'pt-BR')
    })
  return { cities: listed, unplaced }
}

/** Filtra lugares por cidade. `ALL_CITIES` não filtra nada. */
export function filterByCity(places, cityId) {
  if (!cityId || cityId === ALL_CITIES) return places
  return (places || []).filter((p) => cityOfPlace(p) === cityId)
}
