import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { PressableScale, MetaLabel } from '../../components/primitives.jsx'
import Icon from './Icon.jsx'
import { pinHtml, TILE_URL, TILE_ATTR, googleMapsUrl } from '../lib/pin.js'
import { getCity, DEFAULT_CITY } from '../lib/cities.js'

/**
 * Os dois mapas PEQUENOS do app — o que mostra e o que escolhe.
 *
 * Ficam fora da tela do mapa porque não são a tela do mapa: aquele é um mapa de
 * acervo (filtros, rota, legenda), estes são o mapa de UM ponto. Compartilham o
 * pino e a camada de tiles (`lib/pin.js`), e nada mais — misturar os dois casos
 * num componente configurável renderia um bloco de `if`s onde hoje há duas
 * funções curtas.
 */

/**
 * Cria o mapa e devolve a instância.
 *
 * Os dois nascem dentro de um layout que ainda está medindo, e sem o
 * `invalidateSize` desenham um pedaço só dos tiles — o mesmo cuidado da tela do
 * mapa. NENHUM dos dois captura a roda do mouse: eles vivem no meio de uma
 * página que rola, e um mapa que come a rolagem prende a página inteira quando
 * o cursor passa por cima. Quem precisa aproximar usa os botões de zoom.
 */
function useLeaflet(holderRef, options, { zoomButtons = false } = {}) {
  const mapRef = useRef(null)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    if (!holderRef.current || mapRef.current) return
    const map = L.map(holderRef.current, {
      zoomControl: false,
      attributionControl: true,
      scrollWheelZoom: false,
      ...options
    })
    L.tileLayer(TILE_URL, { maxZoom: 19, attribution: TILE_ATTR }).addTo(map)
    if (zoomButtons) L.control.zoom({ position: 'topright' }).addTo(map)
    mapRef.current = map
    const t = setTimeout(() => { map.invalidateSize(); setReady(true) }, 60)
    return () => { clearTimeout(t); map.remove(); mapRef.current = null; setReady(false) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  return [mapRef, ready]
}

/**
 * Minimapa da ficha do lugar.
 *
 * O endereço em texto responde "onde fica?" só para quem já conhece a rua. Ver
 * o ponto no mapa, ali mesmo, responde para todo mundo — e o toque abre o
 * Google Maps, que é o que se faz com o endereço de um lugar na prática.
 */
export function MiniMap({ lat, lng, info, color, height = 170, label }) {
  const holder = useRef(null)
  const [map] = useLeaflet(holder, {
    center: [lat, lng],
    zoom: 16,
    dragging: true,
    doubleClickZoom: false
  })

  useEffect(() => {
    if (!map.current) return
    map.current.setView([lat, lng], 16)
    const marker = L.marker([lat, lng], {
      icon: L.divIcon({
        className: 'place-pin-wrap',
        html: pinHtml(color || 'var(--brand-end)', info, false),
        iconSize: [34, 42],
        iconAnchor: [17, 42]
      }),
      interactive: false
    }).addTo(map.current)
    return () => { marker.remove() }
  }, [map, lat, lng, color, info])

  return (
    <div className="place-minimap" style={{ height }}>
      <div ref={holder} className="place-minimap-canvas" />
      <a
        className="place-minimap-open btn btn-primary"
        href={googleMapsUrl(lat, lng)}
        target="_blank"
        rel="noopener noreferrer"
      >
        <Icon name="pin" size={13} /> {label || 'Abrir no Google Maps'}
      </a>
    </div>
  )
}

/**
 * Seletor de coordenada — "marcar no mapa".
 *
 * Existe porque geocodificar endereço é adivinhação: um complemento, um prédio
 * sem numeração ou uma praça sem nome fazem o melhor geocodificador voltar
 * vazio, e aí não havia caminho nenhum — o lugar simplesmente não entrava no
 * mapa. Aqui a pessoa aponta, e ninguém precisa adivinhar mais nada.
 *
 * O pino segue o CENTRO da tela em vez de ser arrastado: no celular o dedo
 * tapa exatamente o ponto que se quer mirar, e mover o mapa sob uma mira fixa
 * é o gesto que todo app de mapa já ensinou.
 */
export function MapPicker({ value, city = DEFAULT_CITY, onPick, height = 260 }) {
  const holder = useRef(null)
  const start = value || getCity(city)
  const [map, ready] = useLeaflet(holder, {
    center: [value?.latitude ?? start.lat, value?.longitude ?? start.lng],
    zoom: value ? 17 : (getCity(city).zoom ?? 13)
  }, { zoomButtons: true })
  const [center, setCenter] = useState(
    value ? { latitude: value.latitude, longitude: value.longitude } : null
  )

  // O centro do mapa é a coordenada. Ler no `moveend` (e não a cada quadro do
  // arrasto) evita reprocessar estado sessenta vezes por segundo.
  useEffect(() => {
    const m = map.current
    if (!m || !ready) return
    const read = () => {
      const c = m.getCenter()
      setCenter({ latitude: c.lat, longitude: c.lng })
    }
    read()
    m.on('moveend', read)
    return () => { m.off('moveend', read) }
  }, [map, ready])

  return (
    <div className="place-picker" style={{ height }}>
      <div ref={holder} className="place-minimap-canvas" />
      <span className="place-picker-cross" aria-hidden="true">
        <span className="place-picker-pin" />
      </span>
      <div className="place-picker-foot">
        <span style={{ flex: 1, minWidth: 0 }}>
          <MetaLabel>
            {center
              ? `${center.latitude.toFixed(5)}, ${center.longitude.toFixed(5)}`
              : 'Arraste o mapa até o lugar'}
          </MetaLabel>
        </span>
        <PressableScale
          onClick={() => center && onPick(center)}
          disabled={!center}
          className="btn btn-grad"
          style={{ flexShrink: 0, padding: '9px 14px', fontSize: 13 }}
        >
          <Icon name="check" size={13} /> Marcar aqui
        </PressableScale>
      </div>
    </div>
  )
}
