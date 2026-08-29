import { PressableScale } from '../../components/primitives.jsx'
import { CategoryMark, CategoryPill, StarRating, Photo } from './bits.jsx'
import Icon from './Icon.jsx'
import { categoryInfo } from '../lib/categories.js'
import { subtypeLabel } from '../lib/subtypes.js'

/**
 * Cartão de lugar em três variantes — as mesmas do app nativo, porque cada uma
 * responde a uma pergunta diferente:
 *
 *   row     — a lista principal: foto pequena, nome, endereço, nota
 *   compact — a mesma lista SEM foto, para varrer sessenta nomes de uma vez
 *   grid    — os salvos: a foto manda, o texto é legenda
 *
 * A alternância row/compact fica na tela de Explorar e é a diferença entre
 * "escolher onde ir hoje" (quero ver a cara do lugar) e "achar aquele bar"
 * (quero ler a lista).
 */
/**
 * O cartão é um `div` com papel de botão, e não um `<button>`.
 *
 * Ele contém o botão do coração, e botão dentro de botão é HTML inválido: o
 * navegador desfaz o aninhamento na hora de montar a árvore, e o toque no
 * coração passa a abrir a ficha em vez de favoritar. Com `role="button"` +
 * teclado, o cartão continua acessível e o coração continua sendo um botão de
 * verdade, com o próprio rótulo.
 */
const cardRole = (onOpen) => ({
  as: 'div',
  role: 'button',
  tabIndex: 0,
  onClick: onOpen,
  onKeyDown: (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen() }
  }
})

export default function PlaceCard({ place, catMap, subtypeMap, variant = 'row', isDark, onOpen, onToggleFavorite }) {
  const info = categoryInfo(catMap, place.category)
  // O subtipo e o que separa um sushi de uma churrascaria numa lista de
  // sessenta "Restaurante" — na lista ele diz mais que a categoria.
  const subLabel = place.subtype ? subtypeLabel(subtypeMap, place.subtype) : ''
  const cover = place.gallery?.[0] || null
  const isWishlist = place.status === 'wishlist'
  const isClosed = !!place.is_permanently_closed

  const heart = onToggleFavorite ? (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); onToggleFavorite() }}
      aria-label={place.is_favorite ? 'Remover dos salvos' : 'Salvar'}
      aria-pressed={!!place.is_favorite}
      style={{
        background: 'none', border: 'none', cursor: 'pointer', padding: 4, lineHeight: 0,
        color: place.is_favorite ? 'var(--brand-end)' : 'var(--text-tertiary)'
      }}
    >
      <Icon name="heart" size={15} fill={!!place.is_favorite} />
    </button>
  ) : place.is_favorite ? (
    <span style={{ color: 'var(--text)', lineHeight: 0 }}><Icon name="heart" size={14} fill /></span>
  ) : null

  // Nota, "quero ir" ou "fechou" — nunca os três: a linha responde uma coisa só.
  const statusLine = isClosed
    ? <span className="t-meta uppercase tsec">Fechou</span>
    : isWishlist
      ? <span className="t-meta uppercase tsec">Quero ir</span>
      : place.rating > 0
        ? <StarRating value={place.rating} size={11} readOnly />
        : <span className="t-meta uppercase tter">Sem nota</span>

  if (variant === 'grid') {
    return (
      <PressableScale {...cardRole(onOpen)} className="place-grid-card" style={{ textAlign: 'left', padding: 0 }}>
        <div className="place-grid-img">
          {cover
            ? <Photo photo={cover} alt="" style={{ width: '100%', height: '100%' }} />
            : <span className="place-img-empty"><CategoryMark info={info} size={26} isDark={isDark} /></span>}
          <span style={{ position: 'absolute', top: 8, left: 8 }}>
            <CategoryPill info={info} variant="overlay" iconOnly isDark={isDark} />
          </span>
          {place.is_favorite && (
            <span className="place-grid-heart"><Icon name="heart" size={12} fill /></span>
          )}
          {(isWishlist || isClosed) && !(isWishlist && isClosed) && (
            <span className={`place-stripe ${isClosed ? 'is-closed' : ''}`}>
              {isClosed ? 'Fechou' : 'Quero ir'}
            </span>
          )}
        </div>
        <div style={{ padding: 'var(--space-sm)' }}>
          <div className="t-cardTitle clamp-2" style={{ fontSize: 15 }}>{place.name}</div>
          {subLabel && (
            <div className="t-meta uppercase tsec clamp-1" style={{ marginTop: 3 }}>{subLabel}</div>
          )}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginTop: 6 }}>
            {statusLine}
            {place.visits.length > 0 && <span className="t-meta tter">{place.visits.length}×</span>}
          </div>
        </div>
      </PressableScale>
    )
  }

  if (variant === 'compact') {
    return (
      <PressableScale {...cardRole(onOpen)} className="place-compact-card">
        <span className="place-compact-mark"><CategoryMark info={info} size={15} isDark={isDark} /></span>
        <span style={{ flex: 1, minWidth: 0 }}>
          <span className="t-cardTitle clamp-1" style={{ display: 'block' }}>{place.name}</span>
          <span style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 3, minWidth: 0 }}>
            {statusLine}
            {place.visits.length > 0 && <span className="t-meta tter">{place.visits.length}×</span>}
            {subLabel && <span className="t-meta uppercase tsec clamp-1">{subLabel}</span>}
            {place.address && (
              <span className="t-meta uppercase tter clamp-1">{place.address.split(',')[0]}</span>
            )}
          </span>
        </span>
        {heart}
      </PressableScale>
    )
  }

  return (
    <PressableScale {...cardRole(onOpen)} className="place-row-card">
      <span className="place-row-img">
        {cover
          ? <Photo photo={cover} alt="" style={{ width: '100%', height: '100%' }} />
          : <span className="place-img-empty"><CategoryMark info={info} size={22} isDark={isDark} /></span>}
        {cover && (
          <span style={{ position: 'absolute', top: 4, left: 4 }}>
            <CategoryPill info={info} variant="overlay" iconOnly isDark={isDark} />
          </span>
        )}
        {(isWishlist || isClosed) && (
          <span className={`place-stripe ${isClosed ? 'is-closed' : ''}`}>
            {isClosed ? 'Fechou' : 'Quero ir'}
          </span>
        )}
      </span>
      <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className="t-cardTitle clamp-1" style={{ flex: 1 }}>{place.name}</span>
          {heart}
        </span>
        {(subLabel || place.address) && (
          <span className="t-meta uppercase tter clamp-1" style={{ marginTop: 2 }}>
            {[subLabel, place.address].filter(Boolean).join(' · ')}
          </span>
        )}
        <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 6 }}>
          {statusLine}
          {place.visits.length > 0 && <span className="t-meta uppercase tsec">{place.visits.length}×</span>}
        </span>
      </span>
    </PressableScale>
  )
}
