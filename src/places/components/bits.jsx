import { useEffect, useMemo, useRef, useState } from 'react'
import CategoryGlyph from '../../components/CategoryGlyph.jsx'
import { PressableScale, MetaLabel, inputStyle } from '../../components/primitives.jsx'
import Icon from './Icon.jsx'
import { categoryColor } from '../lib/categories.js'
import { photoUrl, photoUrlAsync, remotePhotoUrl } from '../lib/photos.js'

/**
 * Peças pequenas de Lugares. Todas apoiadas nas primitivas do Atlas — a
 * identidade é a mesma, e duplicar o botão ou o cabeçalho aqui seria começar a
 * deixar os dois apps divergirem visualmente na primeira semana.
 */

/**
 * Marca da categoria: FORMA para as oito padrão, ícone colorido para as criadas
 * à mão. É a regra §7.5 do Atlas — a cor só entra onde ela foi escolhida por
 * uma pessoa.
 */
export function CategoryMark({ info, size = 16, isDark = false }) {
  if (!info) return null
  if (info.isCustom) {
    return <Icon name={info.icon} size={size} style={{ color: categoryColor(info, isDark) }} />
  }
  return <CategoryGlyph shape={info.shape || 'dot'} size={size} />
}

/** Etiqueta de categoria (marca + rótulo em mono). `overlay` = sobre foto. */
export function CategoryPill({ info, variant = 'plain', iconOnly = false, isDark, style }) {
  if (!info) return null
  const overlay = variant === 'overlay'
  return (
    <span
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 5,
        padding: '3px 7px', borderRadius: 'var(--radius-xs)',
        background: overlay ? 'rgba(13,13,15,0.55)' : variant === 'chip' ? 'var(--surface-muted)' : 'transparent',
        color: overlay ? '#fff' : info.isCustom ? categoryColor(info, isDark) : 'var(--text)',
        backdropFilter: overlay ? 'blur(4px)' : undefined,
        ...style
      }}
    >
      <CategoryMark info={info} size={11} isDark={isDark} />
      {!iconOnly && <span className="t-microLabel uppercase">{info.label}</span>}
    </span>
  )
}

/**
 * Estrelas. Em modo leitura mostra meia estrela (a nota é média e cai em 4,3),
 * em modo edição só inteiras — pedir "quatro e meio" num toque é precisão que a
 * pessoa não tem como dar.
 */
export function StarRating({ value = 0, onChange, size = 16, readOnly = false, showHalf = true }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2, color: 'var(--star)' }}>
      {[1, 2, 3, 4, 5].map((i) => {
        const filled = i <= value
        const half = showHalf && !filled && i - 0.5 <= value
        const star = (
          <span style={{ position: 'relative', display: 'block', width: size, height: size }}>
            <Icon name="star" size={size} style={{ opacity: filled || half ? 1 : 0.28 }} fill={filled} />
            {half && (
              // Meia estrela: a mesma estrela preenchida, recortada ao meio. Duas
              // formas diferentes brigariam no alinhamento em tamanho 11px.
              <span style={{ position: 'absolute', inset: 0, overflow: 'hidden', width: '50%' }}>
                <Icon name="star" size={size} fill />
              </span>
            )}
          </span>
        )
        if (readOnly || !onChange) return <span key={i}>{star}</span>
        return (
          <PressableScale
            key={i}
            onClick={() => onChange(i === value ? 0 : i)}
            aria-label={`${i} ${i === 1 ? 'estrela' : 'estrelas'}`}
            style={{ background: 'none', border: 'none', padding: 2, color: 'inherit', lineHeight: 0 }}
          >
            {star}
          </PressableScale>
        )
      })}
    </span>
  )
}

/** Botão de alternância sólido (o "SolidToggle" dos filtros). */
export function Toggle({ active, label, icon, onClick, style }) {
  return (
    <PressableScale
      onClick={onClick}
      aria-pressed={active}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 5,
        padding: '7px 11px', borderRadius: 'var(--radius-sm)',
        border: `1px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
        background: active ? 'var(--accent)' : 'transparent',
        color: active ? 'var(--accent-text)' : 'var(--text)',
        fontSize: 13, fontFamily: 'var(--font-text)', fontWeight: 500,
        whiteSpace: 'nowrap', ...style
      }}
    >
      {icon && <Icon name={icon} size={12} />}
      {label}
    </PressableScale>
  )
}

/** Fila horizontal de chips; o ativo recebe o degradê de marca (§7.1). */
export function Chips({ options, activeId, onChange, isDark }) {
  return (
    <div className="places-chips">
      {options.map((opt) => {
        const active = activeId === opt.id
        return (
          <PressableScale
            key={opt.id}
            onClick={() => onChange(opt.id)}
            aria-pressed={active}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 6,
              padding: '8px 12px', borderRadius: 'var(--radius-sm)',
              border: active ? '1px solid transparent' : '1px solid var(--border)',
              background: active ? 'var(--brand-gradient)' : 'transparent',
              color: active ? '#fff' : 'var(--text)',
              whiteSpace: 'nowrap', flexShrink: 0
            }}
          >
            {opt.info && <CategoryMark info={opt.info} size={11} isDark={isDark} />}
            <span className="t-microLabel uppercase">{opt.label}</span>
          </PressableScale>
        )
      })}
    </div>
  )
}

/** Cabeçalho editorial: "Título" + ponto de marca + linha mono. */
export function PlacesHeader({ title, meta, right, onBack }) {
  return (
    <header className="screen-header">
      <div className="head-inner" style={{ alignItems: 'flex-end' }}>
        {onBack && (
          <PressableScale
            onClick={onBack}
            aria-label="Voltar"
            style={{ background: 'none', border: 'none', color: 'var(--text)', padding: '0 8px 4px 0', lineHeight: 0 }}
          >
            <Icon name="back" size={20} />
          </PressableScale>
        )}
        <div style={{ minWidth: 0, flex: 1 }}>
          <h1 className="t-screenTitle" style={{ margin: 0, overflowWrap: 'break-word' }}>
            {title}<span className="brand-text">.</span>
          </h1>
          {meta && <div style={{ marginTop: 5 }}><MetaLabel>{meta}</MetaLabel></div>}
        </div>
        {right && <div style={{ flexShrink: 0, paddingBottom: 2 }}>{right}</div>}
      </div>
    </header>
  )
}

/**
 * Miniatura de foto que resolve a URL (blob local ou Worker/R2).
 *
 * A resolução é ASSÍNCRONA e passa pelo estado do componente. A versão anterior
 * chamava `photoUrl()` no `useState` inicial, que devolvia a URL remota, e a
 * leitura do blob local terminava depois — atualizando um Map que o React não
 * observa. Resultado: a miniatura ficava presa na URL remota (que, sem o cookie
 * de acesso, respondia 401) e o `onError` a escondia. Era esta a "foto que não
 * carrega na miniatura", mesmo com os bytes ali, no próprio aparelho.
 *
 * Se a URL escolhida falhar, cai para a outra UMA vez antes de desistir: um
 * blob revogado pela limpeza do navegador ainda tem cópia no R2, e uma remota
 * fora do ar ainda pode ter blob local.
 */
export function Photo({ photo, alt = '', style, className, onClick }) {
  const id = typeof photo === 'string' ? photo : photo?.id
  const [src, setSrc] = useState(null)
  const [failed, setFailed] = useState(false)
  const triedRemote = useRef(false)

  useEffect(() => {
    let alive = true
    setFailed(false)
    triedRemote.current = false
    if (!id) { setSrc(null); return }
    // Pinta na hora o que já estiver resolvido e corrige depois, se necessário —
    // sem isso, toda rolagem da galeria teria um quadro em branco.
    setSrc(photoUrl(id))
    photoUrlAsync(id).then((url) => { if (alive && url) setSrc(url) }).catch(() => {})
    return () => { alive = false }
  }, [id])

  if (!id || failed) {
    // Placeholder discreto em vez do ícone quebrado do navegador — e em vez de
    // `visibility: hidden`, que deixava um buraco do tamanho da foto na grade.
    return failed ? <span className="photo-missing" aria-label="Foto indisponível" style={style} /> : null
  }

  return (
    <img
      src={src || undefined}
      alt={alt}
      loading="lazy"
      onClick={onClick}
      className={className}
      onError={() => {
        const remote = remotePhotoUrl(id)
        if (!triedRemote.current && src !== remote) {
          triedRemote.current = true
          setSrc(remote)
        } else {
          setFailed(true)
        }
      }}
      style={{ objectFit: 'cover', display: 'block', ...style }}
    />
  )
}

/**
 * Seletor de SUBTIPO — o que o lugar é dentro da categoria.
 *
 * Mostra as sugestões da categoria escolhida mais os subtipos já criados, e
 * deixa criar um novo ali mesmo, sem sair do cadastro: obrigar a pessoa a
 * abandonar o formulário para registrar "Confeitaria" numa tela de
 * configurações garantiria que ninguém usasse o campo.
 *
 * O campo de criação só aparece quando pedido (`+ Criar`), porque na maioria
 * das vezes a sugestão certa já está na lista e um input aberto convida a
 * digitar uma variação do que já existe.
 */
export function SubtypePicker({ options = [], value, onChange, onCreate, categoryLabel }) {
  const [creating, setCreating] = useState(false)
  const [draft, setDraft] = useState('')

  const submit = async () => {
    const name = draft.trim()
    if (!name) { setCreating(false); return }
    const created = await onCreate?.(name)
    if (created) onChange(created.id)
    setDraft('')
    setCreating(false)
  }

  return (
    <div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
        {options.map((opt) => {
          const active = value === opt.id
          return (
            <PressableScale
              key={opt.id}
              onClick={() => onChange(active ? '' : opt.id)}
              aria-pressed={active}
              style={{
                display: 'inline-flex', alignItems: 'center', gap: 5,
                padding: '7px 11px', borderRadius: 'var(--radius-sm)',
                border: `1px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
                background: active ? 'var(--accent)' : 'transparent',
                color: active ? 'var(--accent-text)' : 'var(--text)',
                fontSize: 13, fontFamily: 'var(--font-text)', fontWeight: 500
              }}
            >
              {opt.name}
            </PressableScale>
          )
        })}

        {!creating && (
          <PressableScale
            onClick={() => setCreating(true)}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 5,
              padding: '7px 11px', borderRadius: 'var(--radius-sm)',
              border: '1px dashed var(--border-strong)', background: 'transparent',
              color: 'var(--text-secondary)', fontSize: 13, fontWeight: 500
            }}
          >
            <Icon name="plus" size={12} /> Criar
          </PressableScale>
        )}
      </div>

      {creating && (
        <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
          <input
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); submit() }
              if (e.key === 'Escape') { setDraft(''); setCreating(false) }
            }}
            placeholder={categoryLabel ? `Novo subtipo de ${categoryLabel.toLowerCase()}…` : 'Novo subtipo…'}
            style={{ ...inputStyle, flex: 1 }}
          />
          <PressableScale onClick={submit} className="btn btn-ghost" style={{ flexShrink: 0 }}>
            Adicionar
          </PressableScale>
        </div>
      )}

      {!options.length && !creating && (
        <div style={{ marginTop: 6 }}>
          <MetaLabel>Nenhum subtipo nesta categoria ainda — crie o primeiro</MetaLabel>
        </div>
      )}
    </div>
  )
}

/**
 * Campo de tags com sugestões vindas do que já existe.
 * Vírgula e Enter confirmam; Backspace no campo vazio apaga a última — teclado
 * de celular não tem espaço para um botão de remover em cada etiqueta.
 */
export function TagInput({ value = [], onChange, suggestions = [] }) {
  const [text, setText] = useState('')
  const filtered = useMemo(() => {
    const q = text.trim().toLowerCase()
    const has = new Set(value.map((t) => t.toLowerCase()))
    const list = suggestions.filter((s) => !has.has(s.toLowerCase()))
    return (q ? list.filter((s) => s.toLowerCase().includes(q)) : list).slice(0, 8)
  }, [text, suggestions, value])

  const add = (raw) => {
    const tag = String(raw || '').trim().replace(/,$/, '')
    if (!tag) return
    if (value.some((t) => t.toLowerCase() === tag.toLowerCase())) { setText(''); return }
    onChange([...value, tag])
    setText('')
  }

  return (
    <div>
      <div style={{
        display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center',
        padding: 10, minHeight: 46,
        background: 'var(--surface-muted)', border: '1px solid var(--border)',
        borderRadius: 'var(--radius-md)'
      }}>
        {value.map((tag) => (
          <button
            key={tag}
            type="button"
            onClick={() => onChange(value.filter((t) => t !== tag))}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 5,
              padding: '4px 9px', borderRadius: 'var(--radius-xs)', cursor: 'pointer',
              background: 'var(--accent-subtle)', border: 'none', color: 'var(--text)',
              fontSize: 12, fontFamily: 'var(--font-text)', fontWeight: 600
            }}
          >
            #{tag}<Icon name="close" size={9} />
          </button>
        ))}
        <input
          value={text}
          onChange={(e) => {
            const v = e.target.value
            if (v.endsWith(',')) add(v)
            else setText(v)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); add(text) }
            if (e.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1))
          }}
          onBlur={() => add(text)}
          placeholder={value.length ? 'Adicionar tag' : 'pizza, romântico, vista…'}
          style={{
            flex: 1, minWidth: 130, border: 'none', outline: 'none',
            background: 'transparent', color: 'var(--text)',
            fontSize: 14, fontFamily: 'var(--font-text)', padding: 4
          }}
        />
      </div>
      {filtered.length > 0 && (
        <div style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingTop: 8 }}>
          {filtered.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => add(s)}
              style={{
                display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0,
                padding: '5px 10px', borderRadius: 'var(--radius-pill)', cursor: 'pointer',
                background: 'var(--surface)', border: '1px solid var(--border)',
                color: 'var(--text-secondary)', fontSize: 11, fontFamily: 'var(--font-text)'
              }}
            >
              <Icon name="plus" size={9} />{s}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/**
 * Escolha de fotos. Dois botões, e não um: `capture="environment"` abre a câmera
 * direto no celular, enquanto o seletor comum dá acesso ao rolo — o app nativo
 * tinha os dois caminhos e juntá-los num só custaria um toque a mais sempre.
 */
export function PhotoPicker({ photos = [], onAdd, onRemove, coverId, onSetCover, busy }) {
  const galleryRef = useRef(null)
  const cameraRef = useRef(null)
  const pick = (files) => {
    const list = [...(files || [])]
    if (list.length) onAdd(list)
  }
  return (
    <div>
      <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 4 }}>
        {photos.map((p) => (
          <div key={p.id} style={{ position: 'relative', flexShrink: 0 }}>
            <Photo
              photo={p}
              alt=""
              style={{
                width: 84, height: 84, borderRadius: 'var(--radius-sm)',
                border: coverId === p.id ? '2px solid var(--brand-end)' : '1px solid var(--border)'
              }}
            />
            {coverId === p.id && (
              <span style={{
                position: 'absolute', left: 0, right: 0, bottom: 0, textAlign: 'center',
                background: 'var(--brand-gradient)', color: '#fff', padding: '2px 0',
                borderBottomLeftRadius: 'var(--radius-sm)', borderBottomRightRadius: 'var(--radius-sm)'
              }} className="t-microLabel uppercase">Capa</span>
            )}
            <div style={{ position: 'absolute', top: 3, right: 3, display: 'flex', gap: 3 }}>
              {onSetCover && coverId !== p.id && (
                <button
                  type="button"
                  onClick={() => onSetCover(p.id)}
                  title="Definir como capa"
                  style={iconChip}
                >
                  <Icon name="star" size={10} />
                </button>
              )}
              <button type="button" onClick={() => onRemove(p)} title="Remover foto" style={iconChip}>
                <Icon name="close" size={10} />
              </button>
            </div>
          </div>
        ))}

        <input ref={galleryRef} type="file" accept="image/*" multiple hidden
               onChange={(e) => { pick(e.target.files); e.target.value = '' }} />
        <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden
               onChange={(e) => { pick(e.target.files); e.target.value = '' }} />

        <PressableScale onClick={() => galleryRef.current?.click()} disabled={busy} style={photoSlot}>
          <Icon name="image" size={19} />
          <span className="t-microLabel uppercase" style={{ marginTop: 4 }}>Galeria</span>
        </PressableScale>
        <PressableScale onClick={() => cameraRef.current?.click()} disabled={busy} style={photoSlot}>
          <Icon name="camera" size={19} />
          <span className="t-microLabel uppercase" style={{ marginTop: 4 }}>Câmera</span>
        </PressableScale>
      </div>
      {busy && <div style={{ marginTop: 6 }}><MetaLabel>Processando fotos…</MetaLabel></div>}
    </div>
  )
}

const iconChip = {
  width: 20, height: 20, borderRadius: '50%', cursor: 'pointer',
  background: 'rgba(13,13,15,0.72)', border: 'none', color: '#fff',
  display: 'grid', placeItems: 'center', padding: 0
}

const photoSlot = {
  width: 84, height: 84, flexShrink: 0,
  border: '1px dashed var(--border-strong)', borderRadius: 'var(--radius-sm)',
  background: 'transparent', color: 'var(--text-secondary)',
  display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center'
}

/** Visor de fotos em tela cheia, com setas e contador. */
export function PhotoViewer({ photos = [], index = 0, onClose }) {
  const [i, setI] = useState(index)
  useEffect(() => setI(index), [index])
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose()
      if (e.key === 'ArrowRight') setI((v) => Math.min(v + 1, photos.length - 1))
      if (e.key === 'ArrowLeft') setI((v) => Math.max(v - 1, 0))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [photos.length, onClose])

  if (!photos.length) return null
  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed', inset: 0, zIndex: 60, background: '#000',
        display: 'grid', placeItems: 'center', animation: 'fade-in var(--motion-base) var(--ease-out)'
      }}
    >
      <Photo
        photo={photos[i]}
        alt=""
        style={{ maxWidth: '100vw', maxHeight: '86vh', objectFit: 'contain' }}
      />
      <button onClick={onClose} aria-label="Fechar" style={{ ...viewerChip, top: 'calc(env(safe-area-inset-top) + 16px)', right: 16 }}>
        <Icon name="close" size={18} />
      </button>
      {photos.length > 1 && (
        <>
          <button
            onClick={(e) => { e.stopPropagation(); setI((v) => Math.max(v - 1, 0)) }}
            aria-label="Anterior" disabled={i === 0}
            style={{ ...viewerChip, left: 12, top: '50%', opacity: i === 0 ? 0.3 : 1 }}
          >
            <Icon name="back" size={18} />
          </button>
          <button
            onClick={(e) => { e.stopPropagation(); setI((v) => Math.min(v + 1, photos.length - 1)) }}
            aria-label="Próxima" disabled={i === photos.length - 1}
            style={{ ...viewerChip, right: 12, top: '50%', opacity: i === photos.length - 1 ? 0.3 : 1 }}
          >
            <Icon name="chevron" size={18} />
          </button>
          <span
            className="t-meta"
            style={{
              position: 'fixed', bottom: 'calc(env(safe-area-inset-bottom) + 22px)', left: '50%',
              transform: 'translateX(-50%)', color: '#fff',
              background: 'rgba(0,0,0,0.55)', padding: '6px 12px', borderRadius: 'var(--radius-pill)'
            }}
          >
            {i + 1} / {photos.length}
          </span>
        </>
      )}
      <style>{'@keyframes fade-in { from { opacity: 0 } to { opacity: 1 } }'}</style>
    </div>
  )
}

const viewerChip = {
  position: 'fixed', width: 40, height: 40, borderRadius: '50%', cursor: 'pointer',
  background: 'rgba(255,255,255,0.14)', border: 'none', color: '#fff',
  display: 'grid', placeItems: 'center', zIndex: 61
}
