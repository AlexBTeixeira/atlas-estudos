/** Distância entre coordenadas (Haversine) — porte de `utils/distance.ts`. */

export function haversineDistance(a, b) {
  if (!a || !b) return Infinity
  const R = 6371
  const dLat = toRad(b.latitude - a.latitude)
  const dLon = toRad(b.longitude - a.longitude)
  const lat1 = toRad(a.latitude)
  const lat2 = toRad(b.latitude)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

const toRad = (deg) => (deg * Math.PI) / 180

export function formatDistance(km) {
  if (!isFinite(km)) return ''
  if (km < 1) return `${Math.round(km * 1000)} m`
  if (km < 10) return `${km.toFixed(1)} km`
  return `${Math.round(km)} km`
}

/** Coordenada do lugar como objeto, ou null. As colunas no banco são planas (lat/lng). */
export function coordsOf(place) {
  if (!place || place.lat == null || place.lng == null) return null
  return { latitude: place.lat, longitude: place.lng }
}

/** Posição atual pelo navegador (substitui o expo-location). Resolve null se negado. */
export function currentPosition({ timeout = 10000, maximumAge = 60000 } = {}) {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null)
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ latitude: pos.coords.latitude, longitude: pos.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout, maximumAge }
    )
  })
}
