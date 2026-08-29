import { useMemo } from 'react'
import { Screen, ScrollArea } from '../../components/primitives.jsx'
import CategoryGlyph from '../../components/CategoryGlyph.jsx'
import { usePlaces } from '../state.jsx'
import { PlacesHeader } from '../components/bits.jsx'
import PlaceCard from '../components/PlaceCard.jsx'
import Icon from '../components/Icon.jsx'

/**
 * Salvos — os favoritos em grade, onde a foto manda.
 *
 * É a aba de "pra onde eu vou", diferente de Explorar, que é "o que eu tenho".
 * Por isso a variante `grid`: a decisão de sair para jantar se toma olhando,
 * não lendo.
 */
export default function Saved() {
  const { places, catMap, isDark, push, subtypeMap } = usePlaces()
  const favorites = useMemo(() => places.filter((p) => p.is_favorite), [places])

  return (
    <Screen>
      <PlacesHeader
        title="Salvos"
        meta={`${favorites.length} ${favorites.length === 1 ? 'favorito' : 'favoritos'}`}
      />
      <ScrollArea>
        {favorites.length === 0 ? (
          <div style={{ textAlign: 'center', padding: 'var(--space-xxl) var(--space-lg)' }}>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'center', alignItems: 'center', color: 'var(--text-tertiary)' }}>
              <CategoryGlyph shape="circle" size={22} strokeWidth={1.2} />
              <Icon name="heart" size={40} strokeWidth={1.3} />
              <CategoryGlyph shape="triangle" size={20} strokeWidth={1.2} />
            </div>
            <h2 className="t-sectionTitle" style={{ marginTop: 'var(--space-xl)' }}>Nada salvo ainda.</h2>
            <p className="t-body tsec" style={{ maxWidth: 280, margin: '8px auto 0' }}>
              Toque no coração de qualquer lugar para guardar aqui.
            </p>
          </div>
        ) : (
          <div className="places-grid">
            {favorites.map((p) => (
              <PlaceCard
                key={p.id}
                place={p}
                catMap={catMap}
                subtypeMap={subtypeMap}
                isDark={isDark}
                variant="grid"
                onOpen={() => push('place', { id: p.id })}
              />
            ))}
          </div>
        )}
      </ScrollArea>
    </Screen>
  )
}
