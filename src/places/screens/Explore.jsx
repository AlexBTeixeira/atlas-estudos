import { useMemo, useState } from 'react'
import { Screen, ScrollArea, PressableScale, MetaLabel } from '../../components/primitives.jsx'
import Fab from '../../components/Fab.jsx'
import CategoryGlyph from '../../components/CategoryGlyph.jsx'
import { usePlaces } from '../state.jsx'
import { PlacesHeader, Chips, Toggle } from '../components/bits.jsx'
import PlaceCard from '../components/PlaceCard.jsx'
import Icon from '../components/Icon.jsx'
import { categoryInfo } from '../lib/categories.js'
import { COMPANIONS, placeVisitedWith, companionCounts } from '../lib/companions.js'
import { subtypesForCategory, subtypesInUse } from '../lib/subtypes.js'
import { haversineDistance, coordsOf } from '../lib/distance.js'
import { toggleFavorite } from '../db/places-repo.js'

const SORTS = [
  { id: 'recent', label: 'Recentes' },
  { id: 'rating', label: 'Nota' },
  { id: 'visits', label: 'Visitas' },
  { id: 'name', label: 'Nome' }
]

/** Raio do filtro "perto de mim" — o mesmo do app nativo: dá para ir a pé ou em 10 min de carro. */
const NEARBY_KM = 5

export default function Explore() {
  const { places, catMap, isDark, push, ready, userLocation, requestLocation, customSubtypes, subtypeMap } = usePlaces()
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('todos')
  const [subtype, setSubtype] = useState('todos')
  const [companion, setCompanion] = useState(null)
  const [sortBy, setSortBy] = useState('recent')
  const [status, setStatus] = useState('all')
  const [minRating, setMinRating] = useState(0)
  const [favoritesOnly, setFavoritesOnly] = useState(false)
  const [nearbyOnly, setNearbyOnly] = useState(false)
  const [showFilters, setShowFilters] = useState(false)
  const [view, setView] = useState('row')

  const filtered = useMemo(() => {
    let out = [...places]
    if (status !== 'all') out = out.filter((p) => p.status === status)
    if (favoritesOnly) out = out.filter((p) => p.is_favorite)
    const q = search.trim().toLowerCase()
    if (q) {
      out = out.filter((p) =>
        p.name.toLowerCase().includes(q) ||
        (p.address || '').toLowerCase().includes(q) ||
        (p.tags || []).some((t) => t.toLowerCase().includes(q))
      )
    }
    if (category !== 'todos') out = out.filter((p) => p.category === category)
    if (subtype !== 'todos') out = out.filter((p) => p.subtype === subtype)
    // O filtro é do LUGAR, mas o dado é da VISITA: "com quem já fui aqui".
    // É o que responde "restaurantes onde já fui com a namorada" sem exigir
    // que nenhum lugar seja etiquetado à mão.
    if (companion) out = out.filter((p) => placeVisitedWith(p, companion))
    if (minRating > 0) out = out.filter((p) => p.rating >= minRating)
    if (nearbyOnly && userLocation) {
      out = out.filter((p) => {
        const c = coordsOf(p)
        return c && haversineDistance(userLocation, c) <= NEARBY_KM
      })
    }
    switch (sortBy) {
      case 'rating': out.sort((a, b) => b.rating - a.rating); break
      case 'visits': out.sort((a, b) => b.visits.length - a.visits.length); break
      case 'name': out.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')); break
      default: out.sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))
    }
    return out
  }, [places, search, category, subtype, companion, sortBy, status, minRating, nearbyOnly, userLocation, favoritesOnly])

  const visitedCount = places.filter((p) => p.status === 'visited').length
  const totalVisits = places.reduce((s, p) => s + p.visits.length, 0)

  // Só as categorias que existem em algum lugar + as personalizadas. Oferecer
  // "Hotel" quando não há nenhum hotel é um filtro que só sabe dar zero.
  const categoryOptions = useMemo(() => {
    const used = new Set(places.map((p) => p.category))
    const ids = Object.keys(catMap).filter((id) => used.has(id) || catMap[id].isCustom)
    return [
      { id: 'todos', label: 'Todos' },
      ...ids.map((id) => ({ id, label: catMap[id].label, info: categoryInfo(catMap, id) }))
    ]
  }, [catMap, places])

  /**
   * Subtipos oferecidos: os da categoria escolhida; sem categoria, só os que
   * algum lugar realmente usa. Listar as ~70 sugestões embutidas de uma vez
   * seria uma tira de filtros em que quase todo item dá zero.
   */
  const subtypeOptions = useMemo(() => {
    if (category !== 'todos') {
      const used = new Set(places.filter((p) => p.category === category).map((p) => p.subtype))
      return subtypesForCategory(category, customSubtypes || []).filter((o) => used.has(o.id))
    }
    return subtypesInUse(places, subtypeMap)
  }, [category, places, customSubtypes, subtypeMap])

  const compCounts = useMemo(() => companionCounts(places), [places])

  const hasFilters = search || category !== 'todos' || subtype !== 'todos' || companion ||
    minRating > 0 || nearbyOnly || favoritesOnly || status !== 'all'

  const toggleNearby = async () => {
    if (nearbyOnly) return setNearbyOnly(false)
    const pos = userLocation || await requestLocation()
    if (pos) setNearbyOnly(true)
  }

  return (
    <Screen>
      <PlacesHeader
        title="Explorar"
        meta={`${visitedCount} ${visitedCount === 1 ? 'lugar' : 'lugares'} · ${totalVisits} ${totalVisits === 1 ? 'visita' : 'visitas'}`}
        right={
          <PressableScale
            onClick={() => setShowFilters((s) => !s)}
            aria-label="Filtros"
            aria-pressed={showFilters}
            style={{
              width: 38, height: 38, borderRadius: 'var(--radius-md)',
              display: 'grid', placeItems: 'center',
              background: showFilters ? 'var(--brand-gradient)' : 'var(--surface-muted)',
              border: showFilters ? '1px solid transparent' : '1px solid var(--border)',
              color: showFilters ? '#fff' : 'var(--text)'
            }}
          >
            <Icon name="sliders" size={16} />
          </PressableScale>
        }
      />

      <div className="places-searchbar">
        <div className="places-search">
          <Icon name="search" size={14} style={{ color: 'var(--text-secondary)' }} />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por nome, bairro, tag…"
            aria-label="Buscar lugares"
          />
          {search && (
            <button type="button" onClick={() => setSearch('')} aria-label="Limpar busca">
              <Icon name="close" size={14} />
            </button>
          )}
        </div>
      </div>

      <Chips
        options={categoryOptions}
        activeId={category}
        onChange={(id) => { setCategory(id); setSubtype('todos') }}
        isDark={isDark}
      />

      {showFilters && (
        <div className="places-filters">
          <div>
            <MetaLabel>Status</MetaLabel>
            <div className="places-filter-row">
              {[['all', 'Todos'], ['visited', 'Visitados'], ['wishlist', 'Quero ir']].map(([v, l]) => (
                <Toggle key={v} active={status === v} label={l} onClick={() => setStatus(v)} />
              ))}
            </div>
          </div>
          <div>
            <MetaLabel>Nota mínima</MetaLabel>
            <div className="places-filter-row">
              {[0, 3, 4, 5].map((r) => (
                <Toggle key={r} active={minRating === r} label={r === 0 ? 'Qualquer' : `${r}+`} onClick={() => setMinRating(r)} />
              ))}
            </div>
          </div>
          {/* Com quem já fui — o filtro que a lista de visitas sempre teve o dado
              para responder e nenhuma tela perguntava. */}
          <div>
            <MetaLabel>Com quem já fui</MetaLabel>
            <div className="places-filter-row">
              <Toggle active={!companion} label="Qualquer" onClick={() => setCompanion(null)} />
              {COMPANIONS.filter((c) => compCounts.get(c.v)).map((c) => (
                <Toggle
                  key={c.v}
                  active={companion === c.v}
                  icon={c.icon}
                  label={`${c.label} (${compCounts.get(c.v)})`}
                  onClick={() => setCompanion(companion === c.v ? null : c.v)}
                />
              ))}
            </div>
          </div>

          {subtypeOptions.length > 0 && (
            <div>
              <MetaLabel>Subtipo</MetaLabel>
              <div className="places-filter-row">
                <Toggle active={subtype === 'todos'} label="Todos" onClick={() => setSubtype('todos')} />
                {subtypeOptions.map((o) => (
                  <Toggle
                    key={o.id}
                    active={subtype === o.id}
                    label={o.count ? `${o.name} (${o.count})` : o.name}
                    onClick={() => setSubtype(subtype === o.id ? 'todos' : o.id)}
                  />
                ))}
              </div>
            </div>
          )}

          <div className="places-filter-row">
            <Toggle active={favoritesOnly} label="Favoritos" icon="heart" onClick={() => setFavoritesOnly((f) => !f)} />
            <Toggle active={nearbyOnly} label={`Perto (${NEARBY_KM} km)`} icon="crosshair" onClick={toggleNearby} />
          </div>
        </div>
      )}

      <div className="places-sortbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <MetaLabel>{filtered.length} {filtered.length === 1 ? 'lugar' : 'lugares'}</MetaLabel>
          <button
            type="button"
            onClick={() => setView((v) => (v === 'row' ? 'compact' : 'row'))}
            aria-label={view === 'row' ? 'Ver como lista compacta' : 'Ver com fotos'}
            style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-tertiary)', lineHeight: 0, padding: 2 }}
          >
            <Icon name={view === 'row' ? 'rows' : 'list'} size={15} />
          </button>
        </div>
        <div style={{ display: 'flex', gap: 2 }}>
          {SORTS.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setSortBy(s.id)}
              className="places-sort-pill"
              data-active={sortBy === s.id}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      <ScrollArea>
        {!ready ? (
          <div className="places-skeleton-list">
            {[0, 1, 2].map((i) => <div key={i} className="places-skeleton" />)}
          </div>
        ) : filtered.length === 0 ? (
          <EmptyConstellation
            title={hasFilters ? 'Nada por aqui.' : 'Plante o primeiro pin.'}
            body={hasFilters
              ? 'Tente afrouxar os filtros — ou plante o primeiro pin no atlas.'
              : 'Adicione um lugar para começar a montar seu atlas pessoal.'}
            cta="Adicionar lugar"
            onCta={() => push('place-form')}
          />
        ) : (
          <div className="places-list" data-view={view}>
            {filtered.map((p) => (
              <PlaceCard
                key={p.id}
                place={p}
                catMap={catMap}
                subtypeMap={subtypeMap}
                isDark={isDark}
                variant={view}
                onOpen={() => push('place', { id: p.id })}
                onToggleFavorite={() => toggleFavorite(p.id)}
              />
            ))}
          </div>
        )}
      </ScrollArea>

      <Fab onClick={() => push('place-form')} label="Adicionar lugar" />
    </Screen>
  )
}

/**
 * Vazio como constelação: as formas das categorias em volta do pin de marca.
 * É o único momento em que os glifos aparecem soltos, sem rótulo — o vazio é o
 * lugar certo para mostrar o vocabulário visual do app antes de haver conteúdo.
 */
function EmptyConstellation({ title, body, cta, onCta }) {
  const shapes = [
    { shape: 'circle', x: 6, y: 10, size: 18 },
    { shape: 'triangle', x: 88, y: 16, size: 16 },
    { shape: 'square', x: 2, y: 68, size: 14 },
    { shape: 'leaf', x: 86, y: 84, size: 18 },
    { shape: 'star', x: 48, y: 0, size: 14 },
    { shape: 'diamond', x: 44, y: 100, size: 12 }
  ]
  return (
    <div style={{ textAlign: 'center', padding: 'var(--space-xxl) var(--space-lg)' }}>
      <div style={{ position: 'relative', width: 124, height: 124, margin: '0 auto' }}>
        {shapes.map((g, i) => (
          <span key={i} style={{ position: 'absolute', left: `${g.x}%`, top: `${g.y}%`, color: 'var(--text-tertiary)', opacity: 0.7 }}>
            <CategoryGlyph shape={g.shape} size={g.size} strokeWidth={1.2} />
          </span>
        ))}
        <span
          style={{
            position: 'absolute', top: '50%', left: '50%', transform: 'translate(-50%,-50%)',
            width: 54, height: 54, borderRadius: '50%', background: 'var(--brand-gradient)',
            boxShadow: 'var(--shadow-fab)', display: 'grid', placeItems: 'center', color: '#fff'
          }}
        >
          <Icon name="pin" size={24} />
        </span>
      </div>
      <h2 className="t-sectionTitle" style={{ marginTop: 'var(--space-xl)', marginBottom: 0 }}>{title}</h2>
      <p className="t-body tsec" style={{ maxWidth: 280, margin: 'var(--space-xs) auto 0' }}>{body}</p>
      {cta && (
        <PressableScale
          onClick={onCta}
          style={{
            marginTop: 'var(--space-lg)', padding: '12px 22px', border: 'none',
            borderRadius: 'var(--radius-pill)', background: 'var(--brand-gradient)',
            color: '#fff', fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 14
          }}
        >
          {cta}
        </PressableScale>
      )}
    </div>
  )
}
