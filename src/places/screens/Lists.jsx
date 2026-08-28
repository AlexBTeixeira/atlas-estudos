import { useMemo, useState } from 'react'
import { ScrollArea, PressableScale, MetaLabel, Field, inputStyle } from '../../components/primitives.jsx'
import Sheet from '../../components/Sheet.jsx'
import Fab from '../../components/Fab.jsx'
import { usePlaces } from '../state.jsx'
import { PlacesHeader, CategoryPill, Photo } from '../components/bits.jsx'
import Icon from '../components/Icon.jsx'
import { categoryInfo } from '../lib/categories.js'
import { saveList, deleteList, togglePlaceInList } from '../db/places-repo.js'

const EMOJIS = ['⭐', '🍕', '☕', '🍺', '🌳', '🛍️', '🏨', '📸', '✈️', '🗺️', '🎯', '❤️', '🔥', '🎉', '🌅', '🏔️', '🏖️', '🍦', '🍷', '🥐']

/** Índice das listas. Coleções temáticas — "cafés para trabalhar", "levar visita". */
export function ListsIndex() {
  const { lists, places, push, back } = usePlaces()
  const countOf = (l) => (l.place_ids || []).filter((id) => places.some((p) => p.id === id)).length

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <PlacesHeader title="Listas" meta={`${lists.length} ${lists.length === 1 ? 'coleção' : 'coleções'}`} onBack={back} />
      <ScrollArea>
        {lists.length === 0 ? (
          <div style={{ textAlign: 'center', padding: 'var(--space-xl) 0' }}>
            <span style={{ color: 'var(--text-tertiary)' }}><Icon name="list" size={40} strokeWidth={1.3} /></span>
            <h2 className="t-sectionTitle" style={{ marginTop: 'var(--space-md)' }}>Nenhuma lista.</h2>
            <p className="t-body tsec" style={{ maxWidth: 300, margin: '8px auto 0' }}>
              Listas agrupam lugares por tema, sem mexer na categoria: "cafés para trabalhar", "levar quem vem de fora".
            </p>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {lists.map((l) => (
              <PressableScale
                key={l.id}
                onClick={() => push('list', { id: l.id })}
                className="card"
                style={{ display: 'flex', gap: 14, alignItems: 'center', textAlign: 'left', width: '100%' }}
              >
                <span style={{ fontSize: 26, lineHeight: 1 }}>{l.emoji}</span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span className="t-cardTitle clamp-1" style={{ display: 'block' }}>{l.name}</span>
                  {l.description && <span className="t-body tsec clamp-1" style={{ display: 'block', fontSize: 13 }}>{l.description}</span>}
                  <span style={{ display: 'block', marginTop: 3 }}>
                    <MetaLabel>{countOf(l)} {countOf(l) === 1 ? 'lugar' : 'lugares'}</MetaLabel>
                  </span>
                </span>
                <Icon name="chevron" size={12} />
              </PressableScale>
            ))}
          </div>
        )}
      </ScrollArea>
      <Fab onClick={() => push('list-form')} label="Nova lista" />
    </div>
  )
}

/** Uma lista: o que está nela, e o seletor para pôr mais. */
export function ListDetail({ id }) {
  const { lists, places, catMap, isDark, push, back, notify } = usePlaces()
  const list = lists.find((l) => l.id === id)
  const [picker, setPicker] = useState(false)
  const [confirm, setConfirm] = useState(false)

  const inList = useMemo(() => {
    if (!list) return []
    // Preserva a ORDEM em que os lugares foram adicionados — a lista é uma
    // curadoria, e reordenar por nome apagaria a intenção de quem montou.
    return (list.place_ids || []).map((pid) => places.find((p) => p.id === pid)).filter(Boolean)
  }, [list, places])

  const outside = useMemo(
    () => (list ? places.filter((p) => !(list.place_ids || []).includes(p.id)) : []),
    [list, places]
  )

  if (!list) {
    return <div style={{ display: 'grid', placeItems: 'center', flex: 1 }}><p className="t-body tsec">Lista não encontrada.</p></div>
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <PlacesHeader title={list.name} meta={`${inList.length} ${inList.length === 1 ? 'lugar' : 'lugares'}`} onBack={back} />
      <ScrollArea>
        <div className="card" style={{ textAlign: 'center' }}>
          <div style={{ fontSize: 40, lineHeight: 1 }}>{list.emoji}</div>
          {list.description && <p className="t-body tsec" style={{ margin: '10px 0 0' }}>{list.description}</p>}
          <div style={{ display: 'flex', gap: 8, marginTop: 'var(--space-md)', justifyContent: 'center' }}>
            <PressableScale onClick={() => push('list-form', { id })} className="btn btn-ghost">
              <Icon name="pencil" size={13} /> Editar
            </PressableScale>
            <PressableScale onClick={() => setConfirm(true)} className="btn btn-ghost">
              <Icon name="trash" size={13} /> Excluir
            </PressableScale>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 'var(--space-lg)' }}>
          <MetaLabel>Na lista</MetaLabel>
          <PressableScale
            onClick={() => setPicker((s) => !s)}
            style={{ background: 'none', border: 'none', color: 'var(--text)', padding: 4, fontWeight: 700, fontSize: 13, fontFamily: 'var(--font-text)' }}
          >
            {picker ? 'Fechar' : '+ Adicionar'}
          </PressableScale>
        </div>

        {picker && (
          <div className="card" style={{ marginTop: 8, maxHeight: 300, overflowY: 'auto', padding: 0 }}>
            {outside.length === 0 ? (
              <p className="t-body tsec" style={{ textAlign: 'center', padding: 'var(--space-md)', margin: 0 }}>
                Todos os seus lugares já estão nesta lista.
              </p>
            ) : outside.map((p) => (
              <PressableScale
                key={p.id}
                onClick={() => togglePlaceInList(id, p.id)}
                style={{
                  display: 'flex', alignItems: 'center', gap: 10, width: '100%', textAlign: 'left',
                  padding: '11px var(--space-md)', background: 'none', border: 'none',
                  borderBottom: '1px solid var(--border)', color: 'var(--text)'
                }}
              >
                <CategoryPill info={categoryInfo(catMap, p.category)} variant="chip" iconOnly isDark={isDark} />
                <span className="t-bodyEmphasis clamp-1" style={{ flex: 1 }}>{p.name}</span>
                <Icon name="plus" size={14} />
              </PressableScale>
            ))}
          </div>
        )}

        {inList.length === 0 ? (
          <p className="t-body tsec" style={{ textAlign: 'center', padding: 'var(--space-xl) 0' }}>
            Use “+ Adicionar” para colocar lugares aqui.
          </p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 'var(--space-sm)' }}>
            {inList.map((p) => (
              <div key={p.id} className="card" style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                <PressableScale
                  onClick={() => push('place', { id: p.id })}
                  style={{ display: 'flex', gap: 12, alignItems: 'center', flex: 1, minWidth: 0, background: 'none', border: 'none', padding: 0, textAlign: 'left', color: 'var(--text)' }}
                >
                  <span className="place-row-img" style={{ width: 48, height: 48 }}>
                    {p.gallery?.[0]
                      ? <Photo photo={p.gallery[0]} alt="" style={{ width: '100%', height: '100%' }} />
                      : <span className="place-img-empty"><Icon name="image" size={15} /></span>}
                  </span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span className="t-cardTitle clamp-1" style={{ display: 'block', fontSize: 14 }}>{p.name}</span>
                    <span style={{ display: 'block', marginTop: 3 }}>
                      <CategoryPill info={categoryInfo(catMap, p.category)} isDark={isDark} />
                    </span>
                  </span>
                </PressableScale>
                <button
                  type="button"
                  onClick={() => togglePlaceInList(id, p.id)}
                  aria-label="Tirar da lista"
                  style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-tertiary)', padding: 6, lineHeight: 0 }}
                >
                  <Icon name="close" size={14} />
                </button>
              </div>
            ))}
          </div>
        )}
      </ScrollArea>

      <Sheet open={confirm} onClose={() => setConfirm(false)} title={`Excluir "${list.name}"?`}>
        <p className="t-body tsec" style={{ marginTop: 0 }}>
          Os lugares continuam no seu atlas — só a coleção deixa de existir.
        </p>
        <div style={{ display: 'flex', gap: 8, marginTop: 'var(--space-lg)' }}>
          <PressableScale onClick={() => setConfirm(false)} className="btn btn-ghost" style={{ flex: 1 }}>Cancelar</PressableScale>
          <PressableScale
            onClick={async () => { await deleteList(id); notify('Lista removida.'); back() }}
            className="btn btn-primary" style={{ flex: 1 }}
          >
            Excluir
          </PressableScale>
        </div>
      </Sheet>
    </div>
  )
}

/** Criar / editar lista. A prévia no topo mostra o resultado enquanto se digita. */
export function ListForm({ id }) {
  const { lists, back, notify } = usePlaces()
  const editing = lists.find((l) => l.id === id)
  const [name, setName] = useState(editing?.name || '')
  const [description, setDescription] = useState(editing?.description || '')
  const [emoji, setEmoji] = useState(editing?.emoji || '⭐')
  const [saving, setSaving] = useState(false)

  const handleSave = async () => {
    if (!name.trim()) { notify('Dê um nome à lista.'); return }
    setSaving(true)
    try {
      await saveList({ id, name, description, emoji, place_ids: editing?.place_ids || [] })
      notify(id ? 'Lista atualizada.' : 'Lista criada.')
      back()
    } catch {
      notify('Erro ao salvar.')
      setSaving(false)
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <PlacesHeader title={id ? 'Editar lista' : 'Nova lista'} meta="Coleção temática" onBack={back} />
      <ScrollArea>
        <div className="card" style={{ textAlign: 'center', padding: 'var(--space-xl)' }}>
          <div style={{ fontSize: 56, lineHeight: 1 }}>{emoji}</div>
          <div className="t-sectionTitle" style={{ marginTop: 10 }}>{name || 'Nova lista'}</div>
          {description && <p className="t-body tsec" style={{ margin: '4px 0 0' }}>{description}</p>}
        </div>

        <div style={{ marginTop: 'var(--space-lg)' }}>
          <MetaLabel>Emoji</MetaLabel>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
            {EMOJIS.map((e) => (
              <PressableScale
                key={e}
                onClick={() => setEmoji(e)}
                aria-pressed={e === emoji}
                style={{
                  width: 46, height: 46, fontSize: 22, borderRadius: 'var(--radius-sm)',
                  border: `1px solid ${e === emoji ? 'var(--accent)' : 'var(--border)'}`,
                  background: e === emoji ? 'var(--accent-subtle)' : 'var(--surface)',
                  display: 'grid', placeItems: 'center'
                }}
              >
                {e}
              </PressableScale>
            ))}
          </div>
        </div>

        <Field label="Nome" style={{ marginTop: 'var(--space-lg)' }}>
          <input style={inputStyle} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Cafés para trabalhar" autoFocus={!id} />
        </Field>

        <Field label="Descrição (opcional)" style={{ marginTop: 'var(--space-lg)' }}>
          <textarea
            style={{ ...inputStyle, minHeight: 80, resize: 'vertical', fontFamily: 'var(--font-text)' }}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="O que esses lugares têm em comum?"
          />
        </Field>

        <PressableScale onClick={handleSave} disabled={saving} className="btn btn-grad btn-block" style={{ marginTop: 'var(--space-xl)', padding: '15px 20px' }}>
          <Icon name="check" size={16} /> {saving ? 'Salvando…' : id ? 'Salvar alterações' : 'Criar lista'}
        </PressableScale>
      </ScrollArea>
    </div>
  )
}
