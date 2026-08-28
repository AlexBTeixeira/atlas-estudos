import { useMemo } from 'react'
import { ScrollArea, PressableScale, MetaLabel } from '../../components/primitives.jsx'
import { usePlaces } from '../state.jsx'
import { PlacesHeader, CategoryPill, StarRating, Photo } from '../components/bits.jsx'
import Icon from '../components/Icon.jsx'
import { categoryInfo } from '../lib/categories.js'
import { haversineDistance, formatDistance, coordsOf } from '../lib/distance.js'

/** Raio da vizinhança: o que dá para emendar na mesma saída. */
const RADIUS_KM = 5

/**
 * "Perto daqui" — a partir de UM lugar, não da sua posição.
 *
 * A pergunta que responde é a de quem já está indem a um lugar: "o que mais tem
 * por ali?". Por isso a origem é o lugar aberto, e não o GPS.
 */
export default function Nearby({ id }) {
  const { places, catMap, isDark, push, replace, back } = usePlaces()
  const base = places.find((p) => p.id === id)
  const baseCoords = base ? coordsOf(base) : null

  const nearby = useMemo(() => {
    if (!baseCoords) return []
    return places
      .filter((p) => p.id !== id && coordsOf(p))
      .map((p) => ({ place: p, distance: haversineDistance(baseCoords, coordsOf(p)) }))
      .filter((x) => x.distance <= RADIUS_KM)
      .sort((a, b) => a.distance - b.distance)
  }, [places, id, baseCoords])

  if (!base) {
    return <div style={{ display: 'grid', placeItems: 'center', flex: 1 }}><p className="t-body tsec">Lugar não encontrado.</p></div>
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <PlacesHeader title="Por perto" meta={`A até ${RADIUS_KM} km de ${base.name}`} onBack={back} />
      <ScrollArea>
        {!baseCoords ? (
          <div style={{ textAlign: 'center', padding: 'var(--space-xl) 0' }}>
            <span style={{ color: 'var(--text-tertiary)' }}><Icon name="pin" size={38} strokeWidth={1.3} /></span>
            <h2 className="t-sectionTitle" style={{ marginTop: 'var(--space-md)' }}>Sem coordenadas.</h2>
            <p className="t-body tsec" style={{ maxWidth: 300, margin: '8px auto 0' }}>
              Este lugar não tem localização — sem ela não dá para medir distância. Adicione um endereço na edição.
            </p>
          </div>
        ) : nearby.length === 0 ? (
          <p className="t-body tsec" style={{ textAlign: 'center', padding: 'var(--space-xl) 0' }}>
            Nenhum outro lugar seu dentro de {RADIUS_KM} km.
          </p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {nearby.map(({ place, distance }) => {
              const info = categoryInfo(catMap, place.category)
              const cover = place.gallery?.[0]
              return (
                <PressableScale
                  key={place.id}
                  onClick={() => replace('place', { id: place.id })}
                  className="card"
                  style={{ display: 'flex', gap: 12, alignItems: 'center', textAlign: 'left', width: '100%' }}
                >
                  <span className="place-row-img" style={{ width: 56, height: 56 }}>
                    {cover
                      ? <Photo photo={cover} alt="" style={{ width: '100%', height: '100%' }} />
                      : <span className="place-img-empty"><Icon name="image" size={16} /></span>}
                  </span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span className="t-cardTitle clamp-1" style={{ display: 'block' }}>{place.name}</span>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4 }}>
                      <CategoryPill info={info} isDark={isDark} />
                      {place.rating > 0 && <StarRating value={place.rating} size={10} readOnly />}
                    </span>
                  </span>
                  <span className="t-meta uppercase tsec" style={{ flexShrink: 0 }}>{formatDistance(distance)}</span>
                </PressableScale>
              )
            })}
          </div>
        )}
      </ScrollArea>
    </div>
  )
}
