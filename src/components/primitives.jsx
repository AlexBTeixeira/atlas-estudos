import { useState } from 'react'

/** Press com scale 0.97 + easeOut (ESPEC §7.7). */
export function PressableScale({ as = 'button', style, onClick, children, ...rest }) {
  const [pressed, setPressed] = useState(false)
  const Tag = as
  return (
    <Tag
      onClick={onClick}
      onPointerDown={() => setPressed(true)}
      onPointerUp={() => setPressed(false)}
      onPointerLeave={() => setPressed(false)}
      style={{
        transform: pressed ? 'scale(0.97)' : 'scale(1)',
        transition: 'transform var(--motion-fast) var(--ease-out)',
        cursor: 'pointer',
        ...style
      }}
      {...rest}
    >
      {children}
    </Tag>
  )
}

/** Rótulo em JetBrains Mono, UPPERCASE com tracking (meta/microLabel). */
export function MetaLabel({ children, micro = false, color = 'var(--text-tertiary)', style }) {
  return (
    <span className={micro ? 't-microLabel uppercase' : 't-meta uppercase'} style={{ color, ...style }}>
      {children}
    </span>
  )
}

/** Marca "Atlas." — case natural, o ponto recebe o degradê via background-clip. */
export function Logo({ word = 'Atlas', size = 22 }) {
  return (
    <span className="t-sectionTitle" style={{ fontSize: size, letterSpacing: '-0.02em' }}>
      {word}
      <span className="brand-text">.</span>
    </span>
  )
}

/** Área rolável que respeita safe areas e deixa espaço para a tab bar/FAB.
 *  No desktop, o conteúdo é centralizado numa coluna de leitura (.scroll-inner). */
export function ScrollArea({ children, style }) {
  return (
    <div className="scroll-area" style={style}>
      <div className="scroll-inner">{children}</div>
    </div>
  )
}

/** Cabeçalho de tela (título display + ação opcional à direita). */
export function ScreenHeader({ title, kicker, right }) {
  return (
    <header className="screen-header">
      <div className="head-inner">
        <div style={{ minWidth: 0, flex: 1 }}>
          {kicker && <div style={{ marginBottom: 6 }}><MetaLabel>{kicker}</MetaLabel></div>}
          <h1 className="t-screenTitle" style={{ margin: 0, overflowWrap: 'break-word' }}>{title}</h1>
        </div>
        {right && <div style={{ flexShrink: 0 }}>{right}</div>}
      </div>
    </header>
  )
}

/** Tela = coluna flex que preenche a altura, com animação de entrada. */
export function Screen({ children }) {
  return <div className="screen-enter" style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>{children}</div>
}

/** Estilo padrão de input/textarea de formulário. */
export const inputStyle = {
  width: '100%', padding: '12px 14px', fontSize: 15,
  background: 'var(--surface-muted)', color: 'var(--text)',
  border: '1px solid var(--border)', borderRadius: 'var(--radius-md)', outline: 'none'
}

/** Campo de formulário rotulado (label mono + input/children). */
export function Field({ label, children, style }) {
  return (
    <label style={{ display: 'block', ...style }}>
      <span className="t-label tsec" style={{ display: 'block', marginBottom: 6 }}>{label}</span>
      {children}
    </label>
  )
}

/** Estado vazio com microcópia Atlas. */
export function EmptyState({ children, glyph }) {
  return (
    <div style={{ textAlign: 'center', padding: 'var(--space-xxl) var(--space-lg)', color: 'var(--text-secondary)' }}>
      {glyph && <div style={{ marginBottom: 'var(--space-md)', opacity: 0.5 }}>{glyph}</div>}
      <p className="t-body" style={{ maxWidth: 260, margin: '0 auto' }}>{children}</p>
    </div>
  )
}
