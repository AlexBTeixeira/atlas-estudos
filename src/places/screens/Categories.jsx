import { useMemo, useState } from 'react'
import { ScrollArea, PressableScale, MetaLabel, Field, inputStyle } from '../../components/primitives.jsx'
import Sheet from '../../components/Sheet.jsx'
import CategoryGlyph from '../../components/CategoryGlyph.jsx'
import { usePlaces } from '../state.jsx'
import { PlacesHeader } from '../components/bits.jsx'
import Icon from '../components/Icon.jsx'
import {
  BUILT_IN_CATEGORIES, CATEGORY_LABELS, CATEGORY_SHAPES,
  ICON_PALETTE, COLOR_PALETTE, categoryColor, categoryInfo
} from '../lib/categories.js'
import { saveCategory, deleteCategory, saveSubtype, deleteSubtype } from '../db/places-repo.js'
import { subtypesForCategory, subtypeId } from '../lib/subtypes.js'

/**
 * Categorias.
 *
 * As oito padrão não são editáveis: elas carregam as FORMAS da identidade
 * (§7.5), e deixar renomear "Café" para "Padaria" faria o círculo significar
 * duas coisas. Quem precisa de outra coisa cria a sua — e aí, sim, escolhe
 * ícone e cor, porque ali a escolha é da pessoa.
 */
export function CategoriesScreen() {
  const { customCategories, places, catMap, customSubtypes, push, back, notify } = usePlaces()
  const [pending, setPending] = useState(null)
  const [pendingSub, setPendingSub] = useState(null)
  // Qual categoria está com os subtipos abertos. Uma de cada vez: as oito
  // padrão mais as próprias, todas expandidas, seriam ~80 linhas de subtipo
  // numa tela cujo assunto principal são as categorias.
  const [openSubs, setOpenSubs] = useState(null)

  const usage = useMemo(() => {
    const m = new Map()
    for (const p of places) m.set(p.category, (m.get(p.category) || 0) + 1)
    return m
  }, [places])

  /** Quantos lugares usam cada subtipo — o número que a linha mostra e que a
   *  confirmação de remoção precisa citar. */
  const subUsage = useMemo(() => {
    const m = new Map()
    for (const p of places) if (p.subtype) m.set(p.subtype, (m.get(p.subtype) || 0) + 1)
    return m
  }, [places])

  const subsOf = (catId) => subtypesForCategory(catId, customSubtypes || [])

  const addSubtype = async (catId, name) => {
    const id = subtypeId(catId, name)
    if (!id) { notify('Dê um nome ao subtipo.'); return null }
    if (subsOf(catId).some((o) => o.id === id)) { notify('Esse subtipo já existe aqui.'); return null }
    const row = await saveSubtype({ category: catId, name })
    if (row) notify(`Subtipo “${row.name}” criado.`)
    return row
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <PlacesHeader title="Categorias" meta={`${customCategories.length} personalizadas · 8 padrão`} onBack={back} />
      <ScrollArea>
        <PressableScale onClick={() => push('category-form')} className="btn btn-grad btn-block">
          <Icon name="plus" size={15} /> Nova categoria
        </PressableScale>

        <div style={{ marginTop: 'var(--space-xl)' }}><MetaLabel>Minhas categorias</MetaLabel></div>
        {customCategories.length === 0 ? (
          <div className="card" style={{ marginTop: 8 }}>
            <p className="t-body tsec" style={{ margin: 0, textAlign: 'center' }}>
              Você ainda não criou categorias próprias.
            </p>
          </div>
        ) : (
          <div className="card" style={{ marginTop: 8, padding: 0 }}>
            {customCategories.map((c, i) => (
              <div key={c.id}>
                <div className="places-cat-row" data-last={i === customCategories.length - 1 && openSubs !== c.id ? '' : undefined}>
                  <span
                    className="place-info-icon"
                    style={{ background: `${c.color_light}22`, color: c.color_light }}
                  >
                    <Icon name={c.icon} size={15} />
                  </span>
                  <span className="t-cardTitle clamp-1" style={{ flex: 1, fontSize: 14 }}>{c.name}</span>
                  <MetaLabel>{usage.get(c.id) || 0}</MetaLabel>
                  <SubsToggle
                    count={subsOf(c.id).length}
                    open={openSubs === c.id}
                    onClick={() => setOpenSubs(openSubs === c.id ? null : c.id)}
                  />
                  <button type="button" onClick={() => push('category-form', { id: c.id })} aria-label="Editar" className="visit-action">
                    <Icon name="pencil" size={14} />
                  </button>
                  <button type="button" onClick={() => setPending(c)} aria-label="Remover" className="visit-action">
                    <Icon name="trash" size={14} />
                  </button>
                </div>
                {openSubs === c.id && (
                  <SubtypePanel
                    categoryId={c.id}
                    subs={subsOf(c.id)}
                    usage={subUsage}
                    onAdd={(n) => addSubtype(c.id, n)}
                    onRemove={setPendingSub}
                    onRename={saveSubtype}
                  />
                )}
              </div>
            ))}
          </div>
        )}

        <div style={{ marginTop: 'var(--space-lg)' }}><MetaLabel>Padrão</MetaLabel></div>
        <div className="card" style={{ marginTop: 8, padding: 0 }}>
          {BUILT_IN_CATEGORIES.map((id, i) => (
            <div key={id}>
              <div className="places-cat-row" data-last={i === BUILT_IN_CATEGORIES.length - 1 && openSubs !== id ? '' : undefined}>
                <span className="place-info-icon"><CategoryGlyph shape={CATEGORY_SHAPES[id]} size={15} /></span>
                <span className="t-cardTitle clamp-1" style={{ flex: 1, fontSize: 14 }}>{CATEGORY_LABELS[id]}</span>
                <MetaLabel>{usage.get(id) || 0}</MetaLabel>
                {/* As oito padrão não são editáveis, mas os SUBTIPOS delas são:
                    a forma da categoria é identidade, "sushi" dentro de
                    restaurante é vocabulário de quem usa o app. */}
                <SubsToggle
                  count={subsOf(id).length}
                  open={openSubs === id}
                  onClick={() => setOpenSubs(openSubs === id ? null : id)}
                />
              </div>
              {openSubs === id && (
                <SubtypePanel
                  categoryId={id}
                  subs={subsOf(id)}
                  usage={subUsage}
                  onAdd={(n) => addSubtype(id, n)}
                  onRemove={setPendingSub}
                  onRename={saveSubtype}
                />
              )}
            </div>
          ))}
        </div>
        <p className="t-body tsec" style={{ fontSize: 13, marginTop: 'var(--space-sm)' }}>
          As oito padrão se distinguem por forma, não por cor — é a mesma regra dos cursos no Atlas Estudos.
          Os <strong>subtipos</strong> de qualquer categoria (sushi, confeitaria, cervejaria…) você cria e
          remove aqui, pelo botão de etiqueta em cada linha.
        </p>

        <Sheet open={!!pending} onClose={() => setPending(null)} title={`Remover "${pending?.name || ''}"?`}>
          <p className="t-body tsec" style={{ marginTop: 0 }}>
            Os {usage.get(pending?.id) || 0} lugares que a usam continuam no atlas — passam a aparecer como “Outro”.
          </p>
          <div style={{ display: 'flex', gap: 8, marginTop: 'var(--space-lg)' }}>
            <PressableScale onClick={() => setPending(null)} className="btn btn-ghost" style={{ flex: 1 }}>Cancelar</PressableScale>
            <PressableScale
              onClick={async () => { await deleteCategory(pending.id); setPending(null); notify('Categoria removida.') }}
              className="btn btn-primary" style={{ flex: 1 }}
            >
              Remover
            </PressableScale>
          </div>
        </Sheet>

        <Sheet open={!!pendingSub} onClose={() => setPendingSub(null)} title={`Remover “${pendingSub?.name || ''}”?`}>
          <p className="t-body tsec" style={{ marginTop: 0 }}>
            {(subUsage.get(pendingSub?.id) || 0) === 0
              ? 'Nenhum lugar usa este subtipo.'
              : `Os ${subUsage.get(pendingSub?.id)} lugares que o usam continuam no atlas — eles apenas deixam de aparecer neste filtro.`}
            {pendingSub && !pendingSub.isCustom && ' Ele é uma sugestão embutida: some da lista, mas volta a ser oferecido numa versão futura do app.'}
          </p>
          <div style={{ display: 'flex', gap: 8, marginTop: 'var(--space-lg)' }}>
            <PressableScale onClick={() => setPendingSub(null)} className="btn btn-ghost" style={{ flex: 1 }}>Cancelar</PressableScale>
            <PressableScale
              onClick={async () => { await deleteSubtype(pendingSub.id); setPendingSub(null); notify('Subtipo removido.') }}
              className="btn btn-primary" style={{ flex: 1 }}
            >
              Remover
            </PressableScale>
          </div>
        </Sheet>
      </ScrollArea>
    </div>
  )
}

/** Botão que abre/fecha os subtipos de uma categoria, com quantos são. */
function SubsToggle({ count, open, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={open}
      aria-label={open ? 'Fechar subtipos' : 'Ver subtipos'}
      className="visit-action"
      style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: open ? 'var(--text)' : undefined }}
    >
      <Icon name="tag" size={14} />
      <span className="t-microLabel">{count}</span>
    </button>
  )
}

/**
 * Subtipos de UMA categoria: listar, criar, renomear e remover.
 *
 * As sugestões embutidas aparecem junto com as criadas à mão e se comportam
 * igual — renomear "Sushi" grava uma linha própria com o mesmo id
 * determinístico, então a mudança pega nos lugares que já apontavam para ele
 * em vez de deixá-los órfãos.
 */
function SubtypePanel({ categoryId, subs, usage, onAdd, onRemove, onRename }) {
  const [draft, setDraft] = useState('')
  const [editing, setEditing] = useState(null)
  const [editName, setEditName] = useState('')

  const submit = async () => {
    const name = draft.trim()
    if (!name) return
    const row = await onAdd(name)
    if (row) setDraft('')
  }

  const commitRename = async () => {
    const name = editName.trim()
    // O id é derivado do NOME. Renomear de verdade (e não só trocar o rótulo)
    // criaria um id novo e desgarraria os lugares — por isso só o rótulo muda,
    // mantendo o id da linha original.
    if (name && name !== editing.name) await onRename({ id: editing.id, category: categoryId, name })
    setEditing(null)
  }

  return (
    <div className="places-sub-panel">
      {subs.length === 0 && (
        <div style={{ padding: '2px 0 8px' }}>
          <MetaLabel>Nenhum subtipo nesta categoria</MetaLabel>
        </div>
      )}

      {subs.map((o) => (
        <div key={o.id} className="places-sub-row">
          {editing?.id === o.id ? (
            <>
              <input
                autoFocus
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') { e.preventDefault(); commitRename() }
                  if (e.key === 'Escape') setEditing(null)
                }}
                style={{ ...inputStyle, flex: 1, padding: '6px 9px', fontSize: 13 }}
              />
              <button type="button" onClick={commitRename} aria-label="Salvar" className="visit-action">
                <Icon name="check" size={14} />
              </button>
              <button type="button" onClick={() => setEditing(null)} aria-label="Cancelar" className="visit-action">
                <Icon name="close" size={14} />
              </button>
            </>
          ) : (
            <>
              <span className="t-label clamp-1" style={{ flex: 1, minWidth: 0, fontSize: 13 }}>{o.name}</span>
              {!o.isCustom && <MetaLabel micro>SUGESTÃO</MetaLabel>}
              <MetaLabel>{usage.get(o.id) || 0}</MetaLabel>
              <button
                type="button" className="visit-action" aria-label={`Renomear ${o.name}`}
                onClick={() => { setEditing(o); setEditName(o.name) }}
              >
                <Icon name="pencil" size={13} />
              </button>
              <button
                type="button" className="visit-action" aria-label={`Remover ${o.name}`}
                onClick={() => onRemove(o)}
              >
                <Icon name="trash" size={13} />
              </button>
            </>
          )}
        </div>
      ))}

      <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); submit() } }}
          placeholder="Novo subtipo…"
          style={{ ...inputStyle, flex: 1, padding: '8px 10px', fontSize: 13 }}
        />
        <PressableScale onClick={submit} className="btn btn-ghost" style={{ flexShrink: 0, padding: '8px 14px' }}>
          <Icon name="plus" size={13} /> Adicionar
        </PressableScale>
      </div>
    </div>
  )
}

export function CategoryForm({ id }) {
  const { customCategories, isDark, back, notify } = usePlaces()
  const editing = customCategories.find((c) => c.id === id)
  const [name, setName] = useState(editing?.name || '')
  const [icon, setIcon] = useState(editing?.icon || 'star')
  const [colorIdx, setColorIdx] = useState(() => {
    const i = COLOR_PALETTE.findIndex((p) => p.light === editing?.color_light)
    return i >= 0 ? i : 0
  })
  const [saving, setSaving] = useState(false)

  const current = COLOR_PALETTE[colorIdx]
  const shown = isDark ? current.dark : current.light

  const handleSave = async () => {
    if (!name.trim()) { notify('Dê um nome à categoria.'); return }
    setSaving(true)
    try {
      await saveCategory({ id, name, icon, color_light: current.light, color_dark: current.dark })
      notify(id ? 'Categoria atualizada.' : 'Categoria criada.')
      back()
    } catch {
      notify('Erro ao salvar.')
      setSaving(false)
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <PlacesHeader title={id ? 'Editar categoria' : 'Nova categoria'} meta="Ícone e cor são seus" onBack={back} />
      <ScrollArea>
        <div className="card" style={{ textAlign: 'center', padding: 'var(--space-xl)' }}>
          <span
            style={{
              width: 68, height: 68, borderRadius: 'var(--radius-lg)', display: 'inline-grid', placeItems: 'center',
              background: `${shown}22`, color: shown
            }}
          >
            <Icon name={icon} size={30} />
          </span>
          <div className="t-sectionTitle" style={{ marginTop: 12 }}>{name || 'Nova categoria'}</div>
        </div>

        <Field label="Nome" style={{ marginTop: 'var(--space-lg)' }}>
          <input style={inputStyle} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Padaria, Pet, Trabalho…" autoFocus={!id} />
        </Field>

        <div style={{ marginTop: 'var(--space-lg)' }}>
          <MetaLabel>Ícone</MetaLabel>
          <div className="places-icon-grid">
            {ICON_PALETTE.map((n) => (
              <PressableScale
                key={n}
                onClick={() => setIcon(n)}
                aria-pressed={n === icon}
                aria-label={n}
                style={{
                  aspectRatio: '1', borderRadius: 'var(--radius-sm)', display: 'grid', placeItems: 'center',
                  border: `1px solid ${n === icon ? 'var(--accent)' : 'var(--border)'}`,
                  background: n === icon ? 'var(--accent)' : 'var(--surface)',
                  color: n === icon ? 'var(--accent-text)' : 'var(--text-secondary)'
                }}
              >
                <Icon name={n} size={17} />
              </PressableScale>
            ))}
          </div>
        </div>

        <div style={{ marginTop: 'var(--space-lg)' }}>
          <MetaLabel>Cor</MetaLabel>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
            {COLOR_PALETTE.map((c, i) => (
              <PressableScale
                key={i}
                onClick={() => setColorIdx(i)}
                aria-pressed={i === colorIdx}
                aria-label={`Cor ${i + 1}`}
                style={{
                  width: 38, height: 38, borderRadius: '50%',
                  background: isDark ? c.dark : c.light,
                  border: i === colorIdx ? '3px solid var(--text)' : '1px solid var(--border)'
                }}
              />
            ))}
          </div>
          <p className="t-body tsec" style={{ fontSize: 13, marginTop: 10 }}>
            Cada cor tem uma versão para o modo claro e outra para o escuro — a etiqueta continua legível nos dois.
          </p>
        </div>

        <PressableScale onClick={handleSave} disabled={saving} className="btn btn-grad btn-block" style={{ marginTop: 'var(--space-xl)', padding: '15px 20px' }}>
          <Icon name="check" size={16} /> {saving ? 'Salvando…' : id ? 'Salvar alterações' : 'Criar categoria'}
        </PressableScale>
      </ScrollArea>
    </div>
  )
}
