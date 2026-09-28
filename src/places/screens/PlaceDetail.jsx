import { useMemo, useState } from 'react'
import { ScrollArea, PressableScale, MetaLabel } from '../../components/primitives.jsx'
import Sheet from '../../components/Sheet.jsx'
import { usePlaces } from '../state.jsx'
import { CategoryPill, StarRating, Photo, PhotoViewer } from '../components/bits.jsx'
import { MiniMap } from '../components/MapBits.jsx'
import Icon from '../components/Icon.jsx'
import { companionIcon, companionLabel } from '../lib/companions.js'
import { subtypeLabel } from '../lib/subtypes.js'
import { categoryInfo, pinColor } from '../lib/categories.js'
import { googleMapsUrl } from '../lib/pin.js'
import { sharePlace } from '../lib/places-export.js'
import {
  toggleFavorite, deletePlace, deleteVisit, markVisited,
  duplicatePlace, setCoverPhoto, togglePlaceInList, togglePermanentlyClosed
} from '../db/places-repo.js'


const dateLabel = (iso) =>
  new Date(iso).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' })

export default function PlaceDetail({ id }) {
  const { places, lists, catMap, isDark, push, back, replace, notify, subtypeMap } = usePlaces()
  const place = places.find((p) => p.id === id)
  const [viewer, setViewer] = useState(null)
  const [confirm, setConfirm] = useState(null)   // 'place' | { visitId }
  const [listPicker, setListPicker] = useState(false)

  const listsContaining = useMemo(
    () => lists.filter((l) => (l.place_ids || []).includes(id)),
    [lists, id]
  )

  if (!place) {
    return (
      <div style={{ display: 'grid', placeItems: 'center', flex: 1, padding: 'var(--space-xxl)' }}>
        <p className="t-body tsec">Este lugar não está mais aqui.</p>
      </div>
    )
  }

  const info = categoryInfo(catMap, place.category)
  const isWishlist = place.status === 'wishlist'
  const gallery = place.gallery || []

  const handleShare = async () => {
    const r = await sharePlace(place)
    if (r === 'copied') notify('Link e detalhes copiados.')
    if (r === 'failed') notify('Não consegui compartilhar por aqui.')
  }

  const handleDelete = async () => {
    setConfirm(null)
    await deletePlace(id)
    notify('Lugar removido.')
    back()
  }

  const handleDeleteVisit = async (visitId) => {
    setConfirm(null)
    await deleteVisit(visitId)
    notify('Visita removida. A nota foi recalculada.')
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <ScrollArea style={{ paddingTop: 0 }}>
        <div className="place-hero">
          {gallery.length > 0 ? (
            <div className="place-hero-strip">
              {gallery.map((ph, i) => (
                <Photo
                  key={ph.id}
                  photo={ph}
                  alt=""
                  onClick={() => setViewer(i)}
                  style={{ width: '100%', height: '100%', flexShrink: 0, scrollSnapAlign: 'center', cursor: 'zoom-in' }}
                />
              ))}
            </div>
          ) : (
            <div className="place-hero-empty"><Icon name="camera" size={40} /></div>
          )}

          <div className="place-hero-veil" />

          <div className="place-hero-bar">
            <PressableScale onClick={back} aria-label="Voltar" style={heroChip}><Icon name="back" size={16} /></PressableScale>
            <div style={{ display: 'flex', gap: 8 }}>
              <PressableScale onClick={handleShare} aria-label="Compartilhar" style={heroChip}><Icon name="share" size={15} /></PressableScale>
              <PressableScale
                onClick={() => toggleFavorite(id)}
                aria-label={place.is_favorite ? 'Remover dos salvos' : 'Salvar'}
                aria-pressed={!!place.is_favorite}
                style={heroChip}
              >
                <Icon name="heart" size={15} fill={!!place.is_favorite} />
              </PressableScale>
            </div>
          </div>

          <div className="place-hero-title">
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
              <CategoryPill info={info} variant="overlay" isDark={isDark} />
              {/* Subtipo ao lado da categoria: "Restaurante · Sushi" é o par que
                  identifica o lugar; separá-los em duas partes da tela obrigaria
                  a procurar a segunda metade. */}
              {place.subtype && (
                <span className="place-badge">{subtypeLabel(subtypeMap, place.subtype)}</span>
              )}
              {isWishlist && <span className="place-badge is-brand">Quero ir</span>}
              {place.is_permanently_closed && (
                <span className="place-badge is-closed"><Icon name="ban" size={10} /> Fechou</span>
              )}
            </div>
            <h1 className="t-screenTitle clamp-3" style={{ margin: 0, color: '#fff' }}>
              {place.name}<span className="brand-text">.</span>
            </h1>
            {place.address && (
              <div className="t-meta uppercase clamp-1" style={{ color: 'rgba(255,255,255,0.72)', marginTop: 8 }}>
                {place.address}
              </div>
            )}
          </div>
        </div>

        <div className="place-body">
          {!isWishlist && (place.rating > 0 || place.visits.length > 0 || gallery.length > 0) && (
            <div className="place-stats">
              {place.rating > 0 && (
                <div>
                  <div className="t-bigNumber" style={{ fontSize: 26 }}>{place.rating.toFixed(1)}</div>
                  <MetaLabel micro>Nota</MetaLabel>
                  <div style={{ marginTop: 4 }}><StarRating value={place.rating} size={10} readOnly /></div>
                </div>
              )}
              {place.visits.length > 0 && (
                <div>
                  <div className="t-bigNumber" style={{ fontSize: 26 }}>{place.visits.length}</div>
                  <MetaLabel micro>Visitas</MetaLabel>
                </div>
              )}
              {gallery.length > 0 && (
                <div>
                  <div className="t-bigNumber" style={{ fontSize: 26 }}>{gallery.length}</div>
                  <MetaLabel micro>Fotos</MetaLabel>
                </div>
              )}
            </div>
          )}

          {place.is_permanently_closed && (
            <div className="card" style={{ display: 'flex', gap: 12, alignItems: 'center', marginTop: 'var(--space-lg)' }}>
              <Icon name="ban" size={18} />
              <div style={{ flex: 1 }}>
                <div className="t-bodyEmphasis">Este lugar fechou</div>
                {place.closed_at && (
                  <MetaLabel>
                    Registrado em {new Date(place.closed_at).toLocaleDateString('pt-BR', { month: 'short', year: 'numeric' })}
                  </MetaLabel>
                )}
              </div>
            </div>
          )}

          <div style={{ marginTop: 'var(--space-lg)' }}>
            {isWishlist ? (
              <PressableScale onClick={() => markVisited(id).then(() => notify('Marcado como visitado.'))} className="btn btn-grad btn-block">
                <Icon name="check" size={16} /> Já fui aqui
              </PressableScale>
            ) : (
              <PressableScale onClick={() => push('visit-form', { placeId: id })} className="btn btn-grad btn-block">
                <Icon name="plus" size={16} /> Registrar visita
              </PressableScale>
            )}

            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <PressableScale onClick={() => push('place-form', { id })} className="btn btn-ghost" style={{ flex: 1 }}>
                <Icon name="pencil" size={14} /> Editar
              </PressableScale>
              {place.lat != null && place.lng != null && (
                <a
                  className="btn btn-ghost"
                  style={{ flex: 1, textDecoration: 'none' }}
                  href={googleMapsUrl(place.lat, place.lng)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <Icon name="pin" size={14} /> Abrir mapa
                </a>
              )}
              <PressableScale onClick={() => setListPicker(true)} aria-label="Adicionar a lista" className="btn btn-ghost" style={{ flex: '0 0 auto' }}>
                <Icon name="list" size={14} />
              </PressableScale>
            </div>
          </div>

          {(place.address || place.lat != null) && (
            <Section label="Endereço">
              <div className="card" style={{ display: 'flex', gap: 12 }}>
                <span className="place-info-icon"><Icon name="pin" size={16} /></span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="t-bodyEmphasis" style={{ fontSize: 14 }}>
                    {place.address || 'Marcado no mapa, sem endereço escrito'}
                  </div>
                  {place.lat != null && (
                    <PressableScale
                      onClick={() => push('nearby', { id })}
                      style={{ background: 'none', border: 'none', padding: '6px 0 0', color: 'var(--text-secondary)' }}
                    >
                      <span className="t-meta uppercase">Ver lugares próximos →</span>
                    </PressableScale>
                  )}
                </div>
              </div>

              {/* O mapa na própria ficha. O endereço em texto responde "onde
                  fica?" só para quem já conhece a rua; o ponto responde para
                  todo mundo, e o botão leva ao Google Maps, que é o que se faz
                  com o endereço de um lugar na prática. */}
              {place.lat != null && place.lng != null ? (
                <div style={{ marginTop: 8 }}>
                  <MiniMap
                    lat={place.lat}
                    lng={place.lng}
                    info={info}
                    color={pinColor(info, isDark)}
                    height={180}
                  />
                </div>
              ) : (
                <div style={{ marginTop: 8 }}>
                  <MetaLabel>Sem coordenada — abra “Editar” e marque no mapa para ele aparecer aqui</MetaLabel>
                </div>
              )}
            </Section>
          )}

          {place.notes && (
            <Section label="Notas">
              <div className="card">
                <p className="t-bodyEmphasis" style={{ margin: 0, fontStyle: 'italic' }}>“{place.notes}”</p>
              </div>
            </Section>
          )}

          {place.tags.length > 0 && (
            <Section label="Tags">
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {place.tags.map((t) => <span key={t} className="place-tag">{t}</span>)}
              </div>
            </Section>
          )}

          {listsContaining.length > 0 && (
            <Section label="Em listas">
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {listsContaining.map((l) => (
                  <PressableScale key={l.id} onClick={() => push('list', { id: l.id })} className="place-list-pill">
                    <span style={{ fontSize: 15 }}>{l.emoji}</span>
                    <span className="t-label">{l.name}</span>
                  </PressableScale>
                ))}
              </div>
            </Section>
          )}

          {gallery.length > 0 && (
            <Section label="Capa">
              <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 4 }}>
                {gallery.map((ph) => (
                  <PressableScale
                    key={ph.id}
                    onClick={() => setCoverPhoto(id, ph.id).then(() => notify('Capa definida.'))}
                    aria-label="Definir como capa"
                    style={{
                      padding: 0, border: place.cover_photo_id === ph.id ? '2px solid var(--brand-end)' : '1px solid var(--border)',
                      borderRadius: 'var(--radius-sm)', overflow: 'hidden', flexShrink: 0, background: 'none', lineHeight: 0
                    }}
                  >
                    <Photo photo={ph} alt="" style={{ width: 62, height: 62 }} />
                  </PressableScale>
                ))}
              </div>
            </Section>
          )}

          <div style={{ marginTop: 'var(--space-xl)' }}>
            <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 8 }}>
              <h2 className="t-sectionTitle" style={{ margin: 0 }}>Histórico<span className="brand-text">.</span></h2>
              {place.visits.length > 0 && (
                <MetaLabel>{place.visits.length} {place.visits.length === 1 ? 'visita' : 'visitas'}</MetaLabel>
              )}
            </div>

            {place.visits.length === 0 ? (
              <p className="t-body tsec" style={{ textAlign: 'center', padding: 'var(--space-lg) 0' }}>
                {isWishlist ? 'Quando visitar, registre aqui.' : 'Nenhuma visita registrada.'}
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 'var(--space-md)' }}>
                {place.visits.map((visit, index) => {
                  const photos = (place.photos || []).filter((ph) => ph.visit_id === visit.id)
                  // `visit.companions` já vem normalizado por `hydratePlaces` —
                  // inclusive para as visitas antigas, que só têm o singular.
                  const companions = visit.companions || []
                  return (
                    <article key={visit.id} className="visit-card">
                      {/* Só a visita mais recente acende: é a linha do tempo, e o
                          brilho marca "onde você está" e não "isto é importante". */}
                      <span className="visit-dot" data-latest={index === 0 ? '' : undefined} />
                      <header style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                        <span className="t-cardTitle" style={{ flex: 1, minWidth: 120 }}>{dateLabel(visit.date)}</span>
                        <StarRating value={visit.rating} size={12} readOnly />
                        <button
                          type="button" aria-label="Editar visita"
                          onClick={() => push('visit-form', { placeId: id, visitId: visit.id })}
                          className="visit-action"
                        >
                          <Icon name="pencil" size={13} />
                        </button>
                        <button
                          type="button" aria-label="Excluir visita"
                          onClick={() => setConfirm({ visitId: visit.id })}
                          className="visit-action"
                        >
                          <Icon name="close" size={14} />
                        </button>
                      </header>
                      {(companions.length > 0 || visit.poa_em_dobro) && (
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
                          {visit.poa_em_dobro && (
                            <span className="visit-badge"><Icon name="cutlery" size={10} /> Poa em Dobro</span>
                          )}
                          {companions.map((c) => (
                            <span key={c} className="visit-badge">
                              <Icon name={companionIcon(c)} size={10} /> {companionLabel(c)}
                            </span>
                          ))}
                        </div>
                      )}
                      {visit.comment && <p className="t-body tsec" style={{ margin: '8px 0 0' }}>{visit.comment}</p>}
                      {photos.length > 0 && (
                        <div style={{ display: 'flex', gap: 6, overflowX: 'auto', marginTop: 10 }}>
                          {photos.map((ph) => (
                            <Photo
                              key={ph.id}
                              photo={ph}
                              alt=""
                              onClick={() => setViewer(gallery.findIndex((g) => g.id === ph.id))}
                              style={{ width: 68, height: 68, borderRadius: 'var(--radius-sm)', flexShrink: 0, cursor: 'zoom-in' }}
                            />
                          ))}
                        </div>
                      )}
                    </article>
                  )
                })}
              </div>
            )}
          </div>

          <div style={{ display: 'flex', gap: 8, marginTop: 'var(--space-xl)' }}>
            <PressableScale
              onClick={() => duplicatePlace(id).then((c) => { notify('Lugar duplicado.'); replace('place', { id: c.id }) })}
              className="place-quiet-btn"
            >
              <Icon name="copy" size={12} /> Duplicar
            </PressableScale>
            <PressableScale onClick={() => togglePermanentlyClosed(id)} className="place-quiet-btn">
              <Icon name="ban" size={12} /> {place.is_permanently_closed ? 'Reabriu' : 'Fechou'}
            </PressableScale>
            <PressableScale onClick={() => setConfirm('place')} className="place-quiet-btn">
              <Icon name="trash" size={12} /> Excluir
            </PressableScale>
          </div>
        </div>
      </ScrollArea>

      {viewer !== null && (
        <PhotoViewer photos={gallery} index={viewer} onClose={() => setViewer(null)} />
      )}

      <Sheet open={confirm === 'place'} onClose={() => setConfirm(null)} title={`Excluir "${place.name}"?`}>
        <p className="t-body tsec" style={{ marginTop: 0 }}>
          As {place.visits.length} {place.visits.length === 1 ? 'visita' : 'visitas'} e as fotos vão junto. Não dá para desfazer.
        </p>
        <div style={{ display: 'flex', gap: 8, marginTop: 'var(--space-lg)' }}>
          <PressableScale onClick={() => setConfirm(null)} className="btn btn-ghost" style={{ flex: 1 }}>Cancelar</PressableScale>
          <PressableScale onClick={handleDelete} className="btn btn-primary" style={{ flex: 1 }}>Excluir</PressableScale>
        </div>
      </Sheet>

      <Sheet open={!!confirm?.visitId} onClose={() => setConfirm(null)} title="Excluir visita">
        <p className="t-body tsec" style={{ marginTop: 0 }}>A nota do lugar será recalculada sem ela.</p>
        <div style={{ display: 'flex', gap: 8, marginTop: 'var(--space-lg)' }}>
          <PressableScale onClick={() => setConfirm(null)} className="btn btn-ghost" style={{ flex: 1 }}>Cancelar</PressableScale>
          <PressableScale onClick={() => handleDeleteVisit(confirm.visitId)} className="btn btn-primary" style={{ flex: 1 }}>Excluir</PressableScale>
        </div>
      </Sheet>

      <Sheet open={listPicker} onClose={() => setListPicker(false)} title="Adicionar a lista">
        {lists.length === 0 ? (
          <div style={{ textAlign: 'center' }}>
            <p className="t-body tsec">Você ainda não criou nenhuma lista.</p>
            <PressableScale
              onClick={() => { setListPicker(false); push('list-form') }}
              className="btn btn-grad btn-block"
            >
              Criar lista
            </PressableScale>
          </div>
        ) : (
          <div style={{ maxHeight: '52vh', overflowY: 'auto' }}>
            {lists.map((l) => {
              const has = (l.place_ids || []).includes(id)
              return (
                <PressableScale
                  key={l.id}
                  onClick={() => togglePlaceInList(l.id, id)}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 12, width: '100%',
                    padding: '12px 0', background: 'none', border: 'none',
                    borderBottom: '1px solid var(--border)', color: 'var(--text)', textAlign: 'left'
                  }}
                >
                  <span style={{ fontSize: 21 }}>{l.emoji}</span>
                  <span className="t-bodyEmphasis" style={{ flex: 1 }}>{l.name}</span>
                  <span className="task-check" data-done={has ? '' : undefined}>
                    {has && <Icon name="check" size={12} />}
                  </span>
                </PressableScale>
              )
            })}
          </div>
        )}
      </Sheet>
    </div>
  )
}

function Section({ label, children }) {
  return (
    <div style={{ marginTop: 'var(--space-lg)' }}>
      <div style={{ marginBottom: 6 }}><MetaLabel>{label}</MetaLabel></div>
      {children}
    </div>
  )
}

const heroChip = {
  width: 36, height: 36, borderRadius: '50%', border: 'none',
  background: 'rgba(13,13,15,0.5)', backdropFilter: 'blur(6px)',
  color: '#fff', display: 'grid', placeItems: 'center'
}
