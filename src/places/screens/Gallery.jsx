import { useMemo, useState } from 'react'
import { ScrollArea, MetaLabel } from '../../components/primitives.jsx'
import CategoryGlyph from '../../components/CategoryGlyph.jsx'
import { usePlaces } from '../state.jsx'
import { PlacesHeader, Photo, PhotoViewer } from '../components/bits.jsx'
import Icon from '../components/Icon.jsx'

/**
 * Todas as fotos, em mosaico. A ordem é a dos lugares mais recentes primeiro:
 * a galeria funciona como memória recente, não como arquivo cronológico.
 */
export default function Gallery() {
  const { places, back } = usePlaces()
  const [viewer, setViewer] = useState(null)

  const photos = useMemo(() => {
    const out = []
    for (const p of places) {
      for (const ph of p.gallery || []) out.push({ ...ph, placeName: p.name })
    }
    return out
  }, [places])

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <PlacesHeader
        title="Galeria"
        meta={photos.length ? `${photos.length} ${photos.length === 1 ? 'foto' : 'fotos'} no atlas` : 'Sem fotos'}
        onBack={back}
      />
      <ScrollArea>
        {photos.length === 0 ? (
          <div style={{ textAlign: 'center', padding: 'var(--space-xxl) var(--space-lg)' }}>
            <div style={{ display: 'flex', gap: 12, justifyContent: 'center', alignItems: 'center', color: 'var(--text-tertiary)' }}>
              <CategoryGlyph shape="square" size={20} strokeWidth={1.2} />
              <Icon name="image" size={42} strokeWidth={1.3} />
              <CategoryGlyph shape="circle" size={20} strokeWidth={1.2} />
            </div>
            <h2 className="t-sectionTitle" style={{ marginTop: 'var(--space-lg)' }}>Nenhuma foto.</h2>
            <p className="t-body tsec" style={{ maxWidth: 280, margin: '8px auto 0' }}>
              As fotos dos lugares e das suas visitas aparecem aqui.
            </p>
          </div>
        ) : (
          <div className="places-gallery">
            {photos.map((ph, i) => (
              <button
                key={ph.id}
                type="button"
                onClick={() => setViewer(i)}
                title={ph.placeName}
                style={{ padding: 0, border: 'none', background: 'var(--surface-muted)', cursor: 'zoom-in', aspectRatio: '1', overflow: 'hidden' }}
              >
                <Photo photo={ph} alt={ph.placeName} style={{ width: '100%', height: '100%' }} />
              </button>
            ))}
          </div>
        )}
        {photos.length > 0 && (
          <div style={{ textAlign: 'center', marginTop: 'var(--space-lg)' }}>
            <MetaLabel>Toque para ver em tela cheia</MetaLabel>
          </div>
        )}
      </ScrollArea>
      {viewer !== null && <PhotoViewer photos={photos} index={viewer} onClose={() => setViewer(null)} />}
    </div>
  )
}
