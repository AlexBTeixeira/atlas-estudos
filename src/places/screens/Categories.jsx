import { useMemo, useState } from 'react'
import { ScrollArea, PressableScale, MetaLabel, Field, inputStyle } from '../../components/primitives.jsx'
import Sheet from '../../components/Sheet.jsx'
import CategoryGlyph from '../../components/CategoryGlyph.jsx'
import { usePlaces } from '../state.jsx'
import { PlacesHeader } from '../components/bits.jsx'
import Icon from '../components/Icon.jsx'
import {
  BUILT_IN_CATEGORIES, CATEGORY_LABELS, CATEGORY_SHAPES,
  ICON_PALETTE, COLOR_PALETTE, categoryColor
} from '../lib/categories.js'
import { saveCategory, deleteCategory } from '../db/places-repo.js'

/**
 * Categorias.
 *
 * As oito padrão não são editáveis: elas carregam as FORMAS da identidade
 * (§7.5), e deixar renomear "Café" para "Padaria" faria o círculo significar
 * duas coisas. Quem precisa de outra coisa cria a sua — e aí, sim, escolhe
 * ícone e cor, porque ali a escolha é da pessoa.
 */
export function CategoriesScreen() {
  const { customCategories, places, push, back, notify } = usePlaces()
  const [pending, setPending] = useState(null)

  const usage = useMemo(() => {
    const m = new Map()
    for (const p of places) m.set(p.category, (m.get(p.category) || 0) + 1)
    return m
  }, [places])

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
              <div key={c.id} className="places-cat-row" data-last={i === customCategories.length - 1 ? '' : undefined}>
                <span
                  className="place-info-icon"
                  style={{ background: `${c.color_light}22`, color: c.color_light }}
                >
                  <Icon name={c.icon} size={15} />
                </span>
                <span className="t-cardTitle clamp-1" style={{ flex: 1, fontSize: 14 }}>{c.name}</span>
                <MetaLabel>{usage.get(c.id) || 0}</MetaLabel>
                <button type="button" onClick={() => push('category-form', { id: c.id })} aria-label="Editar" className="visit-action">
                  <Icon name="pencil" size={14} />
                </button>
                <button type="button" onClick={() => setPending(c)} aria-label="Remover" className="visit-action">
                  <Icon name="trash" size={14} />
                </button>
              </div>
            ))}
          </div>
        )}

        <div style={{ marginTop: 'var(--space-lg)' }}><MetaLabel>Padrão</MetaLabel></div>
        <div className="card" style={{ marginTop: 8, padding: 0 }}>
          {BUILT_IN_CATEGORIES.map((id, i) => (
            <div key={id} className="places-cat-row" data-last={i === BUILT_IN_CATEGORIES.length - 1 ? '' : undefined}>
              <span className="place-info-icon"><CategoryGlyph shape={CATEGORY_SHAPES[id]} size={15} /></span>
              <span className="t-cardTitle clamp-1" style={{ flex: 1, fontSize: 14 }}>{CATEGORY_LABELS[id]}</span>
              <MetaLabel>{usage.get(id) || 0}</MetaLabel>
            </div>
          ))}
        </div>
        <p className="t-body tsec" style={{ fontSize: 13, marginTop: 'var(--space-sm)' }}>
          As oito padrão se distinguem por forma, não por cor — é a mesma regra dos cursos no Atlas Estudos.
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
      </ScrollArea>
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
