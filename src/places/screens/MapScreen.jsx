import { useEffect, useMemo, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { Screen, PressableScale, MetaLabel } from '../../components/primitives.jsx'
import { usePlaces } from '../state.jsx'
import { PlacesHeader, Chips, CategoryMark, Toggle } from '../components/bits.jsx'
import Icon from '../components/Icon.jsx'
import { categoryInfo, pinColor, CATEGORY_ICONS } from '../lib/categories.js'
import { haversineDistance, formatDistance, coordsOf } from '../lib/distance.js'
import { CITIES, ALL_CITIES, DEFAULT_CITY, getCity, citiesInUse, cityOfPlace } from '../lib/cities.js'
import { COMPANIONS, placeVisitedWith, companionCounts } from '../lib/companions.js'
import { getSetting, setSetting } from '../../db/db.js'

/**
 * Mapa — o único lugar do porte que trocou de tecnologia.
 *
 * O app nativo usava `react-native-maps` (Google Maps), que simplesmente não
 * tem implementação para web. Aqui é Leaflet com tiles do OpenStreetMap: sem
 * chave de API, sem custo por carregamento, e o mesmo desenho de pin.
 *
 * O uso era raso — pinos, ajustar o enquadramento e abrir o Google Maps —, e
 * tudo isso sobreviveu. O que o Google fazia e o OSM não faz (rotas dentro do
 * app) já era delegado ao Google Maps por link, e continua sendo.
 */

/** Porto Alegre — a cidade da maior parte dos lugares e o enquadramento padrão. */
const POA = getCity(DEFAULT_CITY)

export default function MapScreen() {
  const { places, catMap, isDark, push, userLocation, requestLocation, notify } = usePlaces()
  const holder = useRef(null)
  const mapRef = useRef(null)
  const layerRef = useRef(null)
  const userMarkerRef = useRef(null)
  const [filter, setFilter] = useState('todos')
  // Cidade: começa em Porto Alegre SEMPRE, e a última escolha é lembrada. O
  // default fixo é de propósito — abrir o mapa no enquadramento de uma viagem
  // de três dias atrás, porque foi a última coisa olhada, seria pior do que
  // abrir onde estão 90% dos lugares.
  const [city, setCityState] = useState(DEFAULT_CITY)
  const [companion, setCompanion] = useState(null)
  const [selected, setSelected] = useState(null)
  const [routeMode, setRouteMode] = useState(false)
  const [routeSel, setRouteSel] = useState([])
  const [showLegend, setShowLegend] = useState(false)

  const pinned = useMemo(() => places.filter((p) => coordsOf(p)), [places])

  const { cities, unplaced } = useMemo(() => citiesInUse(places), [places])
  const compCounts = useMemo(() => companionCounts(places), [places])

  const visible = useMemo(
    () => pinned.filter((p) =>
      (filter === 'todos' || p.category === filter) &&
      (city === ALL_CITIES || cityOfPlace(p) === city) &&
      (!companion || placeVisitedWith(p, companion))
    ),
    [pinned, filter, city, companion]
  )

  // A escolha de cidade é lembrada entre sessões, mas NÃO é o valor inicial:
  // o boot lê a preferência só para não perder o recorte ao trocar de aba.
  useEffect(() => { getSetting('places_map_city', DEFAULT_CITY).then((v) => setCityState(v || DEFAULT_CITY)) }, [])
  const setCity = (id) => { setCityState(id); setSetting('places_map_city', id).catch(() => {}) }

  // --- criação do mapa (uma vez)
  useEffect(() => {
    if (!holder.current || mapRef.current) return
    const map = L.map(holder.current, {
      center: [POA.lat, POA.lng],
      zoom: POA.zoom,
      zoomControl: false,
      // O gesto de duas mãos evita que a rolagem da página, no celular, vire
      // zoom sem querer quando o dedo passa por cima do mapa.
      attributionControl: true
    })
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap'
    }).addTo(map)
    L.control.zoom({ position: 'bottomright' }).addTo(map)
    layerRef.current = L.layerGroup().addTo(map)
    mapRef.current = map
    // O mapa nasce dentro de um layout flex que ainda está medindo; sem isto ele
    // calcula o tamanho errado e desenha só um pedaço dos tiles.
    setTimeout(() => map.invalidateSize(), 60)
    return () => { map.remove(); mapRef.current = null }
  }, [])

  // --- pinos
  useEffect(() => {
    const map = mapRef.current
    const layer = layerRef.current
    if (!map || !layer) return
    layer.clearLayers()

    for (const place of visible) {
      const c = coordsOf(place)
      const info = categoryInfo(catMap, place.category)
      const chosen = routeMode && routeSel.includes(place.id)
      const color = place.is_permanently_closed
        ? '#9ca3af'
        : chosen ? 'var(--brand-end)' : pinColor(info, isDark)

      const marker = L.marker([c.latitude, c.longitude], {
        title: place.name,
        icon: L.divIcon({
          className: 'place-pin-wrap',
          html: pinHtml(color, info, chosen),
          iconSize: [34, 42],
          iconAnchor: [17, 42]
        })
      })
      marker.on('click', () => {
        if (routeMode) {
          setRouteSel((prev) => prev.includes(place.id) ? prev.filter((i) => i !== place.id) : [...prev, place.id])
        } else {
          setSelected(place)
        }
      })
      layer.addLayer(marker)
    }
  }, [visible, catMap, isDark, routeMode, routeSel])

  // --- ponto do usuário
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    if (userMarkerRef.current) { map.removeLayer(userMarkerRef.current); userMarkerRef.current = null }
    if (!userLocation) return
    userMarkerRef.current = L.marker([userLocation.latitude, userLocation.longitude], {
      icon: L.divIcon({ className: 'place-pin-wrap', html: '<span class="place-user-dot"></span>', iconSize: [18, 18], iconAnchor: [9, 9] }),
      interactive: false
    }).addTo(map)
  }, [userLocation])

  /** Enquadra tudo que está visível. Um pin só vira zoom de rua; vários, o retângulo que os contém. */
  const fitAll = () => {
    const map = mapRef.current
    if (!map) return
    const pts = visible.map((p) => { const c = coordsOf(p); return [c.latitude, c.longitude] })
    // Sem pin visível, enquadra a CIDADE escolhida — e não Porto Alegre fixo.
    // Filtrar por Floripa e cair em Porto Alegre porque o filtro deu zero era
    // exatamente o tipo de resposta que não diz o que aconteceu.
    if (pts.length === 0) {
      const c = city === ALL_CITIES ? getCity(DEFAULT_CITY) : getCity(city)
      return map.setView([c.lat, c.lng], c.zoom)
    }
    if (pts.length === 1) return map.setView(pts[0], 15)
    map.fitBounds(L.latLngBounds(pts), { padding: [50, 50], maxZoom: 16 })
  }

  // Reenquadra quando o filtro muda — sem isso, filtrar por "Café" pode deixar a
  // tela apontada para um bairro onde não sobrou nenhum pin.
  useEffect(() => { fitAll() }, [visible.length, filter, city, companion]) // eslint-disable-line react-hooks/exhaustive-deps

  const openRoute = () => {
    const ordered = routeSel.map((id) => visible.find((p) => p.id === id)).filter(Boolean)
    if (ordered.length < 2) return
    const origin = coordsOf(ordered[0])
    const dest = coordsOf(ordered[ordered.length - 1])
    const waypoints = ordered.slice(1, -1).map((p) => { const c = coordsOf(p); return `${c.latitude},${c.longitude}` }).join('|')
    let url = `https://www.google.com/maps/dir/?api=1&origin=${origin.latitude},${origin.longitude}&destination=${dest.latitude},${dest.longitude}`
    if (waypoints) url += `&waypoints=${encodeURIComponent(waypoints)}`
    window.open(url, '_blank', 'noopener')
  }

  const categoryOptions = useMemo(() => {
    const used = new Set(pinned.map((p) => p.category))
    return [
      { id: 'todos', label: 'Todos' },
      ...[...used].map((id) => ({ id, label: categoryInfo(catMap, id).label, info: categoryInfo(catMap, id) }))
    ]
  }, [pinned, catMap])

  const legend = useMemo(() => {
    const seen = new Set(visible.map((p) => p.category))
    return [...seen]
      .map((id) => ({ id, info: categoryInfo(catMap, id) }))
      .sort((a, b) => a.info.label.localeCompare(b.info.label, 'pt-BR'))
  }, [visible, catMap])

  const distanceToSelected = selected && userLocation ? haversineDistance(userLocation, coordsOf(selected)) : null

  return (
    <Screen>
      <PlacesHeader
        title="Mapa"
        meta={`${visible.length} de ${pinned.length} ${pinned.length === 1 ? 'lugar' : 'lugares'} no mapa`}
        right={
          <PressableScale
            onClick={() => { setRouteMode((m) => !m); setRouteSel([]); setSelected(null) }}
            aria-pressed={routeMode}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 6, padding: '9px 12px',
              borderRadius: 'var(--radius-md)',
              background: routeMode ? 'var(--brand-gradient)' : 'var(--surface-muted)',
              border: routeMode ? '1px solid transparent' : '1px solid var(--border)',
              color: routeMode ? '#fff' : 'var(--text)'
            }}
          >
            <Icon name="route" size={13} />
            <span className="t-label" style={{ fontSize: 12, fontWeight: 700 }}>
              {routeSel.length > 0 ? `Rota · ${routeSel.length}` : 'Rota'}
            </span>
          </PressableScale>
        }
      />

      {/* Cidade + com quem. A cidade é o recorte principal do mapa: com lugares
          de viagem no acervo, "enquadrar tudo" abria o Brasil inteiro para
          mostrar dois pins em Floripa e quarenta em Porto Alegre. */}
      <div className="places-mapbar">
        <label className="places-city">
          <Icon name="pin" size={13} />
          <select
            value={city}
            onChange={(e) => setCity(e.target.value)}
            aria-label="Cidade do mapa"
          >
            {cities.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}{c.count ? ` (${c.count})` : ''}
              </option>
            ))}
            <option value={ALL_CITIES}>
              Todas as cidades{pinned.length ? ` (${pinned.length})` : ''}
            </option>
          </select>
        </label>

        {COMPANIONS.filter((c) => compCounts.get(c.v)).length > 0 && (
          <div className="places-mapbar-comp">
            <Toggle active={!companion} label="Todos" onClick={() => setCompanion(null)} />
            {COMPANIONS.filter((c) => compCounts.get(c.v)).map((c) => (
              <Toggle
                key={c.v}
                active={companion === c.v}
                icon={c.icon}
                label={c.label}
                onClick={() => setCompanion(companion === c.v ? null : c.v)}
              />
            ))}
          </div>
        )}
      </div>

      {/* Lugares com coordenada fora de qualquer cidade do catálogo. Sem este
          aviso, eles simplesmente sumiriam e pareceriam dado perdido. */}
      {city !== ALL_CITIES && unplaced > 0 && (
        <div className="places-mapbar-note">
          <MetaLabel>
            {unplaced} {unplaced === 1 ? 'lugar fora' : 'lugares fora'} das cidades da lista ·{' '}
          </MetaLabel>
          <button type="button" className="places-linkish" onClick={() => setCity(ALL_CITIES)}>
            ver todas
          </button>
        </div>
      )}

      <Chips options={categoryOptions} activeId={filter} onChange={setFilter} isDark={isDark} />

      {pinned.length === 0 ? (
        <div style={{ textAlign: 'center', padding: 'var(--space-xxl) var(--space-lg)', flex: 1 }}>
          <span style={{ color: 'var(--text-tertiary)', display: 'inline-block' }}>
            <Icon name="map" size={52} strokeWidth={1} />
          </span>
          <h2 className="t-sectionTitle" style={{ marginTop: 'var(--space-lg)' }}>Nenhum pin no atlas.</h2>
          <p className="t-body tsec" style={{ maxWidth: 300, margin: '8px auto 0' }}>
            Coloque um endereço ao cadastrar um lugar — a coordenada é buscada sozinha e ele aparece aqui.
          </p>
        </div>
      ) : (
        <div className="places-map-wrap">
          <div ref={holder} className="places-map" />

          <div className="places-map-controls">
            <PressableScale onClick={fitAll} aria-label="Enquadrar tudo" style={mapCtl}><Icon name="compress" size={15} /></PressableScale>
            <PressableScale
              onClick={async () => {
                const pos = userLocation || await requestLocation()
                if (pos) mapRef.current?.setView([pos.latitude, pos.longitude], 15)
              }}
              aria-label="Minha localização" style={mapCtl}
            >
              <Icon name="crosshair" size={15} />
            </PressableScale>
            <PressableScale
              onClick={() => setShowLegend((s) => !s)}
              aria-label="Legenda" aria-pressed={showLegend}
              style={{ ...mapCtl, background: showLegend ? 'var(--accent)' : 'var(--surface)', color: showLegend ? 'var(--accent-text)' : 'var(--text)' }}
            >
              <Icon name="info" size={15} />
            </PressableScale>
          </div>

          {showLegend && legend.length > 0 && (
            <div className="places-map-legend">
              <MetaLabel>Legenda</MetaLabel>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
                {legend.map(({ id, info }) => (
                  <span key={id} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ width: 10, height: 10, borderRadius: '50%', background: pinColor(info, isDark), flexShrink: 0 }} />
                    <span className="t-label" style={{ fontSize: 12 }}>{info.label}</span>
                  </span>
                ))}
              </div>
            </div>
          )}

          {routeMode && (
            <div className="places-map-panel">
              <span className="t-bodyEmphasis" style={{ flex: 1, fontSize: 13 }}>
                {routeSel.length === 0 ? 'Toque nos pins na ordem da rota'
                  : routeSel.length === 1 ? '1 lugar — escolha mais um'
                  : `${routeSel.length} lugares · na ordem em que você tocou`}
              </span>
              {routeSel.length >= 2 && (
                <PressableScale onClick={openRoute} className="btn btn-grad" style={{ flexShrink: 0 }}>
                  <Icon name="road" size={13} /> Abrir rota
                </PressableScale>
              )}
            </div>
          )}

          {!routeMode && selected && (
            <div className="places-map-panel is-card">
              <button
                type="button" onClick={() => setSelected(null)} aria-label="Fechar"
                style={{ position: 'absolute', top: 8, right: 10, background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-secondary)', lineHeight: 0 }}
              >
                <Icon name="close" size={14} />
              </button>
              <div style={{ display: 'flex', gap: 12, alignItems: 'center', width: '100%' }}>
                <span className="place-info-icon">
                  <CategoryMark info={categoryInfo(catMap, selected.category)} size={18} isDark={isDark} />
                </span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span className="t-cardTitle clamp-1" style={{ display: 'block' }}>{selected.name}</span>
                  <span className="t-meta uppercase tter clamp-1" style={{ display: 'block', marginTop: 3 }}>
                    {[
                      categoryInfo(catMap, selected.category).label,
                      selected.is_permanently_closed ? 'fechou' : null,
                      selected.rating > 0 ? `${selected.rating.toFixed(1)} ★` : null,
                      distanceToSelected != null ? formatDistance(distanceToSelected) : null
                    ].filter(Boolean).join(' · ')}
                  </span>
                </span>
              </div>
              <div style={{ display: 'flex', gap: 8, width: '100%', marginTop: 10 }}>
                <PressableScale onClick={() => push('place', { id: selected.id })} className="btn btn-primary" style={{ flex: 1 }}>
                  Ver detalhe
                </PressableScale>
                <a
                  className="btn btn-ghost"
                  style={{ flex: 1, textDecoration: 'none' }}
                  href={`https://www.google.com/maps/search/?api=1&query=${selected.lat},${selected.lng}`}
                  target="_blank" rel="noopener noreferrer"
                >
                  <Icon name="pin" size={13} /> Maps
                </a>
              </div>
            </div>
          )}
        </div>
      )}
    </Screen>
  )
}

/**
 * Pin desenhado à mão em SVG, com o ícone da categoria dentro da cabeça —
 * o mesmo desenho do app nativo. Vai como HTML porque o `divIcon` do Leaflet
 * não aceita componente React.
 */
function pinHtml(color, info, selected) {
  const iconName = info.isCustom ? info.icon : CATEGORY_ICONS[info.id]
  return `
    <span class="place-pin ${selected ? 'is-selected' : ''}" style="--pin:${color}">
      <svg width="34" height="42" viewBox="0 0 34 42" aria-hidden="true">
        <path d="M17 41C17 41 32 25.5 32 16A15 15 0 1 0 2 16c0 9.5 15 25 15 25z"
              fill="var(--pin)" stroke="rgba(0,0,0,0.22)" stroke-width="1"/>
        <circle cx="17" cy="15.5" r="7.5" fill="rgba(255,255,255,0.92)"/>
      </svg>
      <span class="place-pin-glyph" style="color:${color}">${MINI_ICONS[iconName] || MINI_ICONS.pin}</span>
    </span>`
}

/**
 * Versão reduzida dos ícones para dentro do pin (10px). Os traços do `Icon.jsx`
 * viram manchas nesse tamanho, então aqui cada forma é simplificada.
 */
const MINI_ICONS = {
  cutlery: '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4 2v4a1.5 1.5 0 0 0 3 0V2M5.5 8v6M11.5 2c-1 1-1.4 2-1.4 3.4S10.6 7.6 11.5 8v6"/></svg>',
  coffee: '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M3 5h8v4.5A3.5 3.5 0 0 1 7.5 13h-1A3.5 3.5 0 0 1 3 9.5z"/><path d="M11 6h1.5a1.75 1.75 0 0 1 0 3.5H11"/></svg>',
  glass: '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3h10l-5 6v4M5.5 13h5"/></svg>',
  tree: '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M8 2l3.5 5H9l2.5 4h-7L7 7H4.5z"/><path d="M8 11v3"/></svg>',
  bag: '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M3.5 5.5h9l-.8 8h-7.4z"/><path d="M6 5.5V4a2 2 0 0 1 4 0v1.5"/></svg>',
  bed: '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M2 13V4M2 8h12v5M2 13h12"/><circle cx="5" cy="6.5" r="1.3"/></svg>',
  camera: '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="2" y="4.5" width="12" height="8.5" rx="1.5"/><circle cx="8" cy="8.7" r="2.4"/><path d="M6 4.5l1-1.5h2l1 1.5"/></svg>',
  pin: '<svg viewBox="0 0 16 16" width="10" height="10" fill="currentColor"><circle cx="8" cy="8" r="3"/></svg>',
  star: '<svg viewBox="0 0 16 16" width="11" height="11" fill="currentColor"><path d="M8 2l1.8 3.9 4.2.5-3.1 2.9.9 4.2L8 11.4 4.2 13.5l.9-4.2L2 6.4l4.2-.5z"/></svg>',
  heart: '<svg viewBox="0 0 16 16" width="11" height="11" fill="currentColor"><path d="M8 14s-6-3.6-6-7.4A3.3 3.3 0 0 1 8 4.8a3.3 3.3 0 0 1 6 1.8C14 10.4 8 14 8 14z"/></svg>',
  home: '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M2.5 7.5L8 3l5.5 4.5"/><path d="M4 7v6h8V7"/></svg>'
}

const mapCtl = {
  width: 38, height: 38, borderRadius: 'var(--radius-md)',
  background: 'var(--surface)', border: '1px solid var(--border)',
  color: 'var(--text)', display: 'grid', placeItems: 'center',
  boxShadow: 'var(--shadow-card)'
}
