import { useMemo, useState } from 'react'
import { ScrollArea, PressableScale, MetaLabel } from '../../components/primitives.jsx'
import { usePlaces } from '../state.jsx'
import { PlacesHeader, Chips, StarRating, CategoryPill, Photo } from '../components/bits.jsx'
import Icon from '../components/Icon.jsx'
import { categoryInfo } from '../lib/categories.js'

/**
 * "Aonde ir?" — o sorteio.
 *
 * Existe porque a pergunta real de uma sexta-feira não é "quais lugares eu
 * tenho", é "decide por mim". Os filtros estreitam o universo e o botão escolhe.
 */
export default function Random() {
  const { places, catMap, isDark, push, back } = usePlaces()
  const [category, setCategory] = useState('todos')
  const [minRating, setMinRating] = useState(0)
  const [onlyVisited, setOnlyVisited] = useState(true)
  const [picked, setPicked] = useState(null)
  const [spin, setSpin] = useState(0)

  const pool = useMemo(() => places.filter((p) => {
    if (onlyVisited && p.status !== 'visited') return false
    if (p.is_permanently_closed) return false   // sortear um lugar que fechou é sortear uma decepção
    if (category !== 'todos' && p.category !== category) return false
    if (p.rating < minRating) return false
    return true
  }), [places, category, minRating, onlyVisited])

  const categoryOptions = useMemo(() => {
    const used = new Set(places.map((p) => p.category))
    return [
      { id: 'todos', label: 'Todas' },
      ...[...used].map((id) => ({ id, label: categoryInfo(catMap, id).label, info: categoryInfo(catMap, id) }))
    ]
  }, [places, catMap])

  const draw = () => {
    if (!pool.length) { setPicked(null); return }
    // Evita repetir o sorteado anterior quando há alternativa: sortear duas
    // vezes o mesmo bar faz o botão parecer quebrado.
    const candidates = pool.length > 1 && picked ? pool.filter((p) => p.id !== picked.id) : pool
    setPicked(candidates[Math.floor(Math.random() * candidates.length)])
    setSpin((s) => s + 1)
  }

  const info = picked ? categoryInfo(catMap, picked.category) : null
  const cover = picked?.gallery?.[0]

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <PlacesHeader title="Aonde ir?" meta="Sorteio" onBack={back} />
      <ScrollArea>
        <h2 className="t-bigNumber" style={{ margin: 0, fontSize: 34 }}>
          Aonde vamos <span className="brand-word">hoje?</span>
        </h2>
        <p className="t-body tsec" style={{ marginTop: 8 }}>Filtre e deixa o atlas escolher.</p>

        <div style={{ marginTop: 'var(--space-xl)' }}>
          <MetaLabel>Categoria</MetaLabel>
        </div>
        <div style={{ margin: '8px calc(var(--space-lg) * -1) 0' }}>
          <Chips options={categoryOptions} activeId={category} onChange={setCategory} isDark={isDark} />
        </div>

        <div style={{ marginTop: 'var(--space-lg)' }}>
          <MetaLabel>Nota mínima</MetaLabel>
          <div style={{ marginTop: 8 }}>
            <StarRating value={minRating} onChange={setMinRating} size={26} showHalf={false} />
          </div>
        </div>

        <PressableScale
          onClick={() => setOnlyVisited((v) => !v)}
          className="card"
          style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 'var(--space-lg)', width: '100%', textAlign: 'left' }}
        >
          <span className="task-check" data-done={onlyVisited ? '' : undefined}>
            {onlyVisited && <Icon name="check" size={12} />}
          </span>
          <span className="t-bodyEmphasis" style={{ flex: 1 }}>Apenas lugares já visitados</span>
        </PressableScale>

        <div style={{ textAlign: 'center', marginTop: 'var(--space-md)' }}>
          <MetaLabel>{pool.length} {pool.length === 1 ? 'candidato' : 'candidatos'}</MetaLabel>
        </div>

        <PressableScale
          onClick={draw}
          disabled={!pool.length}
          className="btn btn-grad btn-block"
          style={{ marginTop: 'var(--space-md)', padding: '15px 20px' }}
        >
          <Icon name="shuffle" size={16} /> Sortear lugar
        </PressableScale>

        {picked && (
          <article key={spin} className="card places-draw" style={{ marginTop: 'var(--space-lg)', padding: 0, overflow: 'hidden' }}>
            {cover
              ? <Photo photo={cover} alt="" style={{ width: '100%', height: 190 }} />
              : <div className="place-img-empty" style={{ height: 130 }}><Icon name="image" size={32} /></div>}
            <div style={{ padding: 'var(--space-md)' }}>
              <CategoryPill info={info} variant="chip" isDark={isDark} />
              <h3 className="t-sectionTitle" style={{ margin: '8px 0 0' }}>{picked.name}</h3>
              {picked.address && <div style={{ marginTop: 4 }}><MetaLabel>{picked.address}</MetaLabel></div>}
              {picked.rating > 0 && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10 }}>
                  <StarRating value={picked.rating} size={14} readOnly />
                  <span className="t-meta tsec">{picked.rating.toFixed(1)}</span>
                </div>
              )}
              <div style={{ display: 'flex', gap: 8, marginTop: 'var(--space-md)' }}>
                <PressableScale onClick={() => push('place', { id: picked.id })} className="btn btn-primary" style={{ flex: 1 }}>
                  Ver detalhes
                </PressableScale>
                <PressableScale onClick={draw} className="btn btn-ghost" style={{ flexShrink: 0 }}>
                  <Icon name="shuffle" size={14} /> De novo
                </PressableScale>
              </div>
            </div>
          </article>
        )}

        {!pool.length && (
          <p className="t-body tsec" style={{ textAlign: 'center', marginTop: 'var(--space-xl)' }}>
            Nenhum lugar passa nesses filtros. Afrouxe a nota mínima ou inclua os que você ainda não visitou.
          </p>
        )}
      </ScrollArea>
    </div>
  )
}
