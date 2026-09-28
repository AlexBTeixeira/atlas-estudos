import { PressableScale, MetaLabel } from './primitives.jsx'

/** Tela sobreposta (detalhe de curso/nota). Slide da direita, header com voltar.
 *  `wide` solta a coluna de leitura (760px) para a largura de conteúdo: é para
 *  telas-painel (detalhe de curso) que se repartem em colunas no desktop. */
export default function Overlay({ onClose, title, icon, kicker, actions, wide = false, children }) {
  const inner = wide ? 'overlay-inner is-wide' : 'overlay-inner'
  return (
    <div
      style={{
        position: 'absolute', inset: 0, zIndex: 30,
        background: 'var(--bg)', display: 'flex', flexDirection: 'column',
        animation: 'overlay-in var(--motion-medium) var(--ease-out)'
      }}
    >
      <header
        style={{
          padding: 'calc(env(safe-area-inset-top) + var(--space-md)) var(--space-lg) var(--space-sm)',
          borderBottom: '1px solid var(--border)'
        }}
      >
        {/* Linha 1: voltar + ícone + kicker + ações. Linha 2: título em largura total
            (evita que o nome do curso quebre no meio da palavra numa coluna estreita). */}
        <div className={inner}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-sm)' }}>
            <PressableScale onClick={onClose} aria-label="Voltar" style={{ background: 'none', border: 'none', fontSize: 22, padding: 4, color: 'var(--text)' }}>‹</PressableScale>
            {icon && <div style={{ width: 36, height: 36, borderRadius: 'var(--radius-md)', background: 'var(--accent-subtle)', display: 'grid', placeItems: 'center', flexShrink: 0 }}>{icon}</div>}
            <div style={{ flex: 1, minWidth: 0 }}>{kicker && <MetaLabel>{kicker}</MetaLabel>}</div>
            {actions}
          </div>
          <h1 className="t-sectionTitle" style={{ margin: '6px 0 0', overflowWrap: 'break-word' }}>{title}</h1>
        </div>
      </header>
      <div className="scroll-area" style={{ paddingBottom: 'calc(var(--space-xxl) + env(safe-area-inset-bottom))' }}>
        <div className={inner}>{children}</div>
      </div>
      <style>{`
        @keyframes overlay-in { from { transform: translateX(12px); opacity: 0; } to { transform: translateX(0); opacity: 1; } }
        @media (min-width: 900px) { .overlay-inner { max-width: 760px; margin: 0 auto; } .overlay-inner.is-wide { max-width: 1180px; } }
      `}</style>
    </div>
  )
}
