import { useEffect, useMemo, useState } from 'react'
import { ScrollArea, PressableScale, MetaLabel, Field, inputStyle } from '../../components/primitives.jsx'
import { usePlaces, useAllTags } from '../state.jsx'
import { PlacesHeader, StarRating, TagInput, PhotoPicker, CategoryMark, SubtypePicker } from '../components/bits.jsx'
import { MiniMap, MapPicker } from '../components/MapBits.jsx'
import Icon from '../components/Icon.jsx'
import { categoryInfo, pinColor } from '../lib/categories.js'
import { DEFAULT_CITY, ALL_CITIES } from '../lib/cities.js'
import { getSetting } from '../../db/db.js'
import { savePlace, deletePhotoRow, setCoverPhoto, saveSubtype } from '../db/places-repo.js'
import { subtypesForCategory } from '../lib/subtypes.js'
import { addPhotos, addPhotoFromUrl } from '../lib/photos.js'
import { api } from '../../api/client.js'

/**
 * Cadastro e edição de lugar — as duas telas do app nativo (`add-place` e
 * `edit-place`) viraram uma. Elas eram 918 linhas com os mesmos onze campos e
 * duas diferenças: pré-preenchimento e gestão de fotos já salvas. Manter duas
 * cópias era como o "cover" acabou funcionando diferente em cada uma.
 */
export default function PlaceForm({ id, prefill }) {
  const { places, catMap, isDark, back, push, notify, userLocation, requestLocation, customSubtypes } = usePlaces()
  const editing = places.find((p) => p.id === id)
  const allTags = useAllTags(places)

  const [name, setName] = useState('')
  const [category, setCategory] = useState('restaurant')
  const [subtype, setSubtype] = useState('')
  const [address, setAddress] = useState('')
  const [notes, setNotes] = useState('')
  const [tags, setTags] = useState([])
  const [rating, setRating] = useState(0)
  const [status, setStatus] = useState('visited')
  const [coords, setCoords] = useState(null)
  const [saving, setSaving] = useState(false)
  const [photoBusy, setPhotoBusy] = useState(false)
  const [geocoding, setGeocoding] = useState(false)
  const [picking, setPicking] = useState(false)
  // Onde o seletor abre quando ainda não há coordenada: a última cidade olhada
  // no mapa. Abrir no meio do Brasil obrigaria a dar cinco zooms antes de
  // conseguir apontar qualquer coisa.
  const [mapCity, setMapCity] = useState(DEFAULT_CITY)
  // Fotos de um lugar AINDA NÃO SALVO precisam de um id de lugar para existir;
  // é gerado aqui e reaproveitado no save, para as fotos não ficarem órfãs.
  const [draftId] = useState(() => id || crypto.randomUUID())
  const targetId = id || draftId

  const photos = useMemo(
    () => (places.find((p) => p.id === targetId)?.photos || []).filter((ph) => !ph.visit_id),
    [places, targetId]
  )
  const coverId = editing?.cover_photo_id || photos[0]?.id || null

  useEffect(() => {
    if (editing) {
      setName(editing.name)
      setCategory(editing.category)
      setSubtype(editing.subtype || '')
      setAddress(editing.address || '')
      setNotes(editing.notes || '')
      setTags(editing.tags || [])
      setRating(editing.rating || 0)
      setStatus(editing.status)
      setCoords(editing.lat != null ? { latitude: editing.lat, longitude: editing.lng } : null)
    } else if (prefill) {
      // Veio da busca do Google: nome, endereço e coordenadas já vêm prontos.
      setName(prefill.name || '')
      setAddress(prefill.address || '')
      if (prefill.lat != null) setCoords({ latitude: prefill.lat, longitude: prefill.lng })
      // As fotos do Google entram COPIADAS para o acervo (via proxy do Worker),
      // não como link: linkar deixaria a foto dependente de uma chave de API que
      // pode ser rotacionada, e de um serviço de terceiros para sempre.
      if (prefill.photoNames?.length) importGooglePhotos(prefill.photoNames)
    }
  }, [id]) // eslint-disable-line react-hooks/exhaustive-deps

  const importGooglePhotos = async (names) => {
    setPhotoBusy(true)
    try {
      // Só as três primeiras: são fotos de terceiros, servem de referência
      // visual, e baixar dez de cada lugar encheria o acervo de foto que não é
      // sua e que você nunca escolheu.
      for (const name of names.slice(0, 3)) {
        await addPhotoFromUrl(targetId, `/api/places/google-photo?name=${encodeURIComponent(name)}`)
      }
    } catch {
      notify('Não consegui trazer as fotos do Google — o resto foi preenchido.')
    } finally {
      setPhotoBusy(false)
    }
  }

  const categoryIds = Object.keys(catMap)

  // Subtipos da categoria escolhida (sugestoes embutidas + criados a mao).
  const subtypeOptions = useMemo(
    () => subtypesForCategory(category, customSubtypes || []),
    [category, customSubtypes]
  )

  /**
   * Trocar de categoria LIMPA o subtipo, a menos que ele exista na nova.
   * "Confeitaria" pendurado num parque nao descreve nada, e o rotulo ficaria na
   * ficha do lugar sem nenhuma tela de onde remove-lo.
   */
  const changeCategory = (nextId) => {
    setCategory(nextId)
    setSubtype((current) => {
      if (!current) return ''
      const keeps = subtypesForCategory(nextId, customSubtypes || []).some((o) => o.id === current)
      return keeps ? current : ''
    })
  }

  const createSubtype = async (name) => {
    const row = await saveSubtype({ category, name })
    if (!row) notify('Dê um nome ao subtipo.')
    return row
  }

  const handleAddPhotos = async (files) => {
    setPhotoBusy(true)
    try {
      await addPhotos(targetId, null, files)
    } catch {
      notify('Não consegui processar essas fotos.')
    } finally {
      setPhotoBusy(false)
    }
  }

  useEffect(() => {
    getSetting('places_map_city', DEFAULT_CITY)
      .then((v) => setMapCity(v && v !== ALL_CITIES ? v : DEFAULT_CITY))
      .catch(() => {})
  }, [])

  const geocodeNow = async () => {
    if (!address.trim()) return
    setGeocoding(true)
    try {
      const r = await api.geocode(address)
      if (r?.lat != null) {
        setCoords({ latitude: r.lat, longitude: r.lng })
        // Quando o servidor teve que simplificar o endereço para achar (tirar o
        // complemento, completar a cidade), dizer POR ONDE ele achou é o que
        // permite confiar — ou corrigir — o ponto sem sair da tela.
        notify(r.matched && r.matched.toLowerCase() !== address.trim().toLowerCase()
          ? `Localizado por “${r.matched}”. Confira o ponto no mapa.`
          : 'Endereço localizado no mapa.')
      } else {
        notify('Não encontrei esse endereço. Marque no mapa — é o caminho que sempre funciona.')
        setPicking(true)
      }
    } catch (e) {
      notify(e?.detail || 'Busca de endereço indisponível agora.')
    } finally {
      setGeocoding(false)
    }
  }

  /**
   * Confirma o ponto escolhido no mapa. Com o endereço em branco, ele é
   * preenchido pela coordenada (geocodificação reversa) — quem apontou no mapa
   * já disse onde é, e digitar a rua depois seria pedir a mesma informação duas
   * vezes.
   */
  const confirmPick = async (c) => {
    setCoords(c)
    setPicking(false)
    if (address.trim()) { notify('Ponto marcado no mapa.'); return }
    try {
      const r = await api.reverseGeocode(c.latitude, c.longitude)
      if (r?.address) {
        setAddress(r.address)
        notify(`Ponto marcado · ${r.address}`)
      } else {
        notify('Ponto marcado no mapa.')
      }
    } catch {
      notify('Ponto marcado no mapa.')
    }
  }

  const handleSave = async () => {
    if (!name.trim()) { notify('O nome é obrigatório.'); return }
    setSaving(true)
    try {
      let finalCoords = coords
      // Sem coordenada mas com endereço: tenta geocodificar ao salvar, em
      // silêncio. É o que enche o mapa sem exigir um passo a mais de ninguém.
      if (!finalCoords && address.trim()) {
        try {
          const r = await api.geocode(address)
          if (r?.lat != null) finalCoords = { latitude: r.lat, longitude: r.lng }
        } catch { /* sem servidor: salva sem coordenada, o mapa ignora */ }
      }
      await savePlace({
        id: targetId,
        name, category, subtype, address, notes, tags,
        rating: status === 'wishlist' ? 0 : rating,
        status,
        lat: finalCoords?.latitude ?? null,
        lng: finalCoords?.longitude ?? null,
        cover_photo_id: coverId
      })
      notify(id ? 'Lugar atualizado.' : status === 'wishlist' ? 'Adicionado à sua lista de "quero ir".' : 'Lugar salvo.')
      back()
    } catch {
      notify('Erro ao salvar.')
      setSaving(false)
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <PlacesHeader title={id ? 'Editar' : 'Novo lugar'} meta={id ? 'Alterar dados' : 'Plante um pin'} onBack={back} />
      <ScrollArea>
        {!id && (
          <PressableScale onClick={() => push('google-search')} className="card place-cta-row">
            <span className="place-info-icon"><Icon name="search" size={15} /></span>
            <span style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
              <span className="t-cardTitle" style={{ display: 'block', fontSize: 14 }}>Buscar no Google Maps</span>
              <MetaLabel>Preenche nome, endereço e coordenadas</MetaLabel>
            </span>
            <Icon name="chevron" size={12} />
          </PressableScale>
        )}

        <div style={{ marginTop: 'var(--space-lg)' }}>
          <MetaLabel>Status</MetaLabel>
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            {[
              { v: 'visited', l: 'Já fui', icon: 'check' },
              { v: 'wishlist', l: 'Quero ir', icon: 'flag' }
            ].map((opt) => {
              const active = status === opt.v
              return (
                <PressableScale
                  key={opt.v}
                  onClick={() => setStatus(opt.v)}
                  aria-pressed={active}
                  style={{
                    flex: 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 7,
                    padding: '12px 10px', borderRadius: 'var(--radius-md)',
                    border: active ? '1px solid transparent' : '1px solid var(--border)',
                    background: active ? 'var(--brand-gradient)' : 'var(--surface)',
                    color: active ? '#fff' : 'var(--text)',
                    fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 14
                  }}
                >
                  <Icon name={opt.icon} size={13} /> {opt.l}
                </PressableScale>
              )
            })}
          </div>
        </div>

        <div style={{ marginTop: 'var(--space-lg)' }}>
          <MetaLabel>Fotos</MetaLabel>
          <div style={{ marginTop: 8 }}>
            <PhotoPicker
              photos={photos}
              coverId={coverId}
              busy={photoBusy}
              onAdd={handleAddPhotos}
              onRemove={(p) => deletePhotoRow(p)}
              onSetCover={(pid) => setCoverPhoto(targetId, pid)}
            />
          </div>
        </div>

        <Field label="Nome *" style={{ marginTop: 'var(--space-lg)' }}>
          <input
            style={inputStyle}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Ex.: Padaria do João"
            autoFocus={!id}
          />
        </Field>

        <div style={{ marginTop: 'var(--space-lg)' }}>
          <MetaLabel>Categoria</MetaLabel>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
            {categoryIds.map((catId) => {
              const info = categoryInfo(catMap, catId)
              const active = category === catId
              return (
                <PressableScale
                  key={catId}
                  onClick={() => changeCategory(catId)}
                  aria-pressed={active}
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: 6,
                    padding: '8px 11px', borderRadius: 'var(--radius-sm)',
                    border: `1px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
                    background: active ? 'var(--accent)' : 'transparent',
                    color: active ? 'var(--accent-text)' : 'var(--text)',
                    fontSize: 13, fontFamily: 'var(--font-text)', fontWeight: 500
                  }}
                >
                  <CategoryMark info={info} size={12} isDark={isDark} />
                  {info.label}
                </PressableScale>
              )
            })}
          </div>
        </div>

        {/* Subtipo — o segundo nível da categoria (sushi, confeitaria, cervejaria).
            "Restaurante" responde pouco quando há sessenta deles; o que se
            procura depois é o tipo de cozinha. Criar um novo acontece aqui
            mesmo: mandar a pessoa a outra tela para registrar "Doceria"
            garantiria que o campo nunca fosse usado. */}
        <div style={{ marginTop: 'var(--space-lg)' }}>
          <MetaLabel>Subtipo (opcional)</MetaLabel>
          <SubtypePicker
            options={subtypeOptions}
            value={subtype}
            onChange={setSubtype}
            onCreate={createSubtype}
            categoryLabel={categoryInfo(catMap, category).label}
          />
        </div>

        <Field label="Endereço" style={{ marginTop: 'var(--space-lg)' }}>
          <input
            style={inputStyle}
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="Rua, número, bairro…"
          />
        </Field>

        {/* Localização — três caminhos, do mais automático ao manual.
            O terceiro (marcar no mapa) existe porque geocodificar é
            adivinhação: complemento, prédio sem numeração ou praça sem nome
            fazem qualquer geocodificador voltar vazio, e antes disto não havia
            saída nenhuma — o lugar simplesmente não entrava no mapa. */}
        <div style={{ marginTop: 'var(--space-lg)' }}>
          <MetaLabel>Localização</MetaLabel>
          {coords && !picking ? (
            <div style={{ marginTop: 8 }}>
              <div className="card" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Icon name="check" size={15} />
                <span className="t-bodyEmphasis" style={{ flex: 1, fontSize: 13 }}>
                  Marcada · {coords.latitude.toFixed(4)}, {coords.longitude.toFixed(4)}
                </span>
                <button
                  type="button" onClick={() => setCoords(null)} aria-label="Remover localização"
                  style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-secondary)', lineHeight: 0 }}
                >
                  <Icon name="close" size={14} />
                </button>
              </div>
              <div style={{ marginTop: 8 }}>
                <MiniMap
                  lat={coords.latitude}
                  lng={coords.longitude}
                  info={categoryInfo(catMap, category)}
                  color={pinColor(categoryInfo(catMap, category), isDark)}
                  height={150}
                />
              </div>
              <PressableScale onClick={() => setPicking(true)} className="btn btn-ghost btn-block" style={{ marginTop: 8 }}>
                <Icon name="map" size={14} /> Ajustar no mapa
              </PressableScale>
            </div>
          ) : picking ? (
            <div style={{ marginTop: 8 }}>
              <MapPicker
                value={coords}
                city={mapCity}
                onPick={confirmPick}
                height={280}
              />
              <PressableScale
                onClick={() => setPicking(false)}
                className="btn btn-ghost btn-block"
                style={{ marginTop: 8, color: 'var(--text-secondary)' }}
              >
                Cancelar
              </PressableScale>
              <MetaLabel>Arraste o mapa até o lugar — o endereço em branco é preenchido pelo ponto</MetaLabel>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
              <PressableScale
                onClick={async () => {
                  const pos = userLocation || await requestLocation()
                  if (pos) setCoords(pos)
                }}
                className="btn btn-ghost btn-block"
              >
                <Icon name="crosshair" size={15} /> Usar minha localização
              </PressableScale>
              {address.trim() && (
                <PressableScale onClick={geocodeNow} disabled={geocoding} className="btn btn-ghost btn-block">
                  <Icon name="search" size={14} /> {geocoding ? 'Procurando…' : 'Buscar pelo endereço'}
                </PressableScale>
              )}
              <PressableScale onClick={() => setPicking(true)} className="btn btn-ghost btn-block">
                <Icon name="map" size={14} /> Marcar no mapa
              </PressableScale>
              <MetaLabel>Sem coordenada, o lugar não aparece no mapa — mas é buscado ao salvar</MetaLabel>
            </div>
          )}
        </div>

        {status === 'visited' && (
          <div style={{ marginTop: 'var(--space-lg)' }}>
            <MetaLabel>Nota</MetaLabel>
            <div style={{ marginTop: 8 }}>
              <StarRating value={rating} onChange={setRating} size={28} showHalf={false} />
            </div>
            {editing?.visits?.length > 0 && (
              <div style={{ marginTop: 6 }}>
                <MetaLabel>A nota vem da média das visitas — editar aqui será sobrescrito na próxima</MetaLabel>
              </div>
            )}
          </div>
        )}

        <div style={{ marginTop: 'var(--space-lg)' }}>
          <MetaLabel>Tags</MetaLabel>
          <div style={{ marginTop: 8 }}>
            <TagInput value={tags} onChange={setTags} suggestions={allTags} />
          </div>
        </div>

        <Field label="Notas" style={{ marginTop: 'var(--space-lg)' }}>
          <textarea
            style={{ ...inputStyle, minHeight: 96, resize: 'vertical', fontFamily: 'var(--font-text)' }}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="O que pedir, qual mesa, o que lembrar…"
          />
        </Field>

        <PressableScale
          onClick={handleSave}
          disabled={saving}
          className="btn btn-grad btn-block"
          style={{ marginTop: 'var(--space-xl)', padding: '15px 20px' }}
        >
          <Icon name="check" size={16} /> {saving ? 'Salvando…' : id ? 'Salvar alterações' : 'Salvar lugar'}
        </PressableScale>
      </ScrollArea>
    </div>
  )
}
