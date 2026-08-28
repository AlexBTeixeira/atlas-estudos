import { useEffect, useRef, useState } from 'react'
import { ScrollArea, PressableScale, MetaLabel } from '../../components/primitives.jsx'
import { usePlaces } from '../state.jsx'
import { PlacesHeader, StarRating } from '../components/bits.jsx'
import Icon from '../components/Icon.jsx'
import { api } from '../../api/client.js'

/**
 * Busca no Google Maps para preencher o cadastro.
 *
 * Duas diferenças em relação ao app nativo, ambas do lado certo:
 *  - a chave da API não está mais aqui (ela era lida do `app.json` embutido no
 *    APK); a busca passa pelo Worker, que guarda o segredo;
 *  - as fotos escolhidas são BAIXADAS para o acervo, e não linkadas. Antes a
 *    foto do lugar era uma URL do Google com a chave dentro — que quebraria no
 *    dia em que a chave fosse rotacionada.
 */
export default function GoogleSearch() {
  const { back, replace, userLocation, notify } = usePlaces()
  const [query, setQuery] = useState('')
  const [results, setResults] = useState([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const timer = useRef(null)

  // Meio segundo de espera: cada tecla digitada é uma chamada cobrada.
  useEffect(() => {
    clearTimeout(timer.current)
    if (!query.trim()) { setResults([]); setError(null); return }
    timer.current = setTimeout(() => run(query), 500)
    return () => clearTimeout(timer.current)
  }, [query]) // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (q) => {
    setLoading(true)
    setError(null)
    try {
      setResults(await api.searchGooglePlaces(q, userLocation))
    } catch (e) {
      setError(e?.detail || 'Não foi possível buscar agora.')
      setResults([])
    } finally {
      setLoading(false)
    }
  }

  const choose = (r) => {
    replace('place-form', {
      prefill: {
        name: r.name,
        address: r.address,
        lat: r.lat,
        lng: r.lng,
        photoNames: r.photos || []
      }
    })
    notify('Dados do Google carregados. Confira antes de salvar.')
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <PlacesHeader title="Buscar" meta="Google Maps" onBack={back} />
      <div style={{ padding: '0 var(--space-lg) var(--space-sm)' }}>
        <div className="places-search">
          <Icon name="search" size={14} style={{ color: 'var(--text-secondary)' }} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Nome do restaurante, café, lugar…"
            autoFocus
            aria-label="Buscar no Google Maps"
          />
          {query && (
            <button type="button" onClick={() => setQuery('')} aria-label="Limpar"><Icon name="close" size={14} /></button>
          )}
        </div>
      </div>

      <ScrollArea>
        {loading && <p className="t-body tsec" style={{ textAlign: 'center' }}>Buscando…</p>}

        {error && !loading && (
          <div className="card" style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
            <Icon name="warn" size={16} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <p className="t-bodyEmphasis" style={{ margin: 0 }}>{error}</p>
              <p className="t-body tsec" style={{ fontSize: 13, marginTop: 6, marginBottom: 0 }}>
                O cadastro manual continua funcionando normalmente — esta busca só existe para poupar digitação.
              </p>
            </div>
          </div>
        )}

        {!loading && !error && !query.trim() && (
          <div style={{ textAlign: 'center', padding: 'var(--space-xl) 0' }}>
            <span style={{ color: 'var(--text-tertiary)' }}><Icon name="search" size={40} strokeWidth={1.3} /></span>
            <h2 className="t-sectionTitle" style={{ marginTop: 'var(--space-md)' }}>Buscar no Google Maps</h2>
            <p className="t-body tsec" style={{ maxWidth: 300, margin: '8px auto 0' }}>
              Digite o nome do lugar para trazer endereço, coordenadas e fotos já preenchidos.
            </p>
          </div>
        )}

        {!loading && !error && query.trim() && results.length === 0 && (
          <p className="t-body tsec" style={{ textAlign: 'center', padding: 'var(--space-lg) 0' }}>
            Nada encontrado para “{query}”.
          </p>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {results.map((r) => (
            <PressableScale
              key={r.placeId}
              onClick={() => choose(r)}
              className="card"
              style={{ display: 'flex', gap: 12, alignItems: 'center', textAlign: 'left', width: '100%' }}
            >
              <span className="place-info-icon"><Icon name="pin" size={16} /></span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span className="t-cardTitle clamp-1" style={{ display: 'block', fontSize: 15 }}>{r.name}</span>
                <span className="t-meta uppercase tter clamp-1" style={{ display: 'block', marginTop: 3 }}>{r.address}</span>
                {r.rating != null && (
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 5 }}>
                    <StarRating value={r.rating} size={11} readOnly />
                    <span className="t-meta tsec">
                      {r.rating.toFixed(1)}{r.userRatings ? ` · ${r.userRatings}` : ''}
                    </span>
                  </span>
                )}
              </span>
              <Icon name="chevron" size={12} />
            </PressableScale>
          ))}
        </div>

        {results.length > 0 && (
          <div style={{ textAlign: 'center', marginTop: 'var(--space-md)' }}>
            <MetaLabel>As fotos escolhidas são copiadas para o seu acervo</MetaLabel>
          </div>
        )}
      </ScrollArea>
    </div>
  )
}
