import { PressableScale, Logo } from './primitives.jsx'
import { NAV_TABS, NavIcon } from './TabBar.jsx'
import { useApp } from '../state/store.jsx'

/**
 * Navegação lateral — usada apenas no desktop (CSS .side-rail). No telefone,
 * a navegação é a TabBar inferior. Estrutura em três faixas: header de marca (fixo),
 * lista de navegação (ROLÁVEL — não corta quando há muitos itens / telas baixas) e
 * rodapé (fixo). Mantém o item ativo com a barra de degradê vertical (ESPEC §7.1).
 */
export default function SideRail({ active, onChange, tabs = NAV_TABS, switcher, footer }) {
  const { syncNow, syncing } = useApp()
  return (
    <nav
      className="side-rail"
      style={{
        flexDirection: 'column', width: 232, flexShrink: 0,
        borderRight: '1px solid var(--border)',
        background: 'var(--surface)',
        height: '100%', minHeight: 0
      }}
    >
      {/* Header bar da marca (faixa fixa no topo) */}
      <div
        style={{
          display: 'flex', alignItems: 'center', gap: 'var(--space-sm)',
          padding: 'var(--space-lg) var(--space-md)',
          borderBottom: '1px solid var(--border)', flexShrink: 0
        }}
      >
        <Logo size={24} onSync={syncNow} syncing={syncing} />
      </div>

      {/* Troca de app. Fica logo abaixo da marca porque e a pergunta anterior a
          "qual tela": no hub, escolher o app vem antes de escolher a secao. */}
      {switcher}

      {/* Lista de navegação — rola sozinha se não couber (corrige o corte) */}
      <div
        style={{
          flex: 1, minHeight: 0, overflowY: 'auto',
          display: 'flex', flexDirection: 'column', gap: 'var(--space-xs)',
          padding: 'var(--space-md) var(--space-md) var(--space-sm)'
        }}
      >
        {tabs.map((t) => {
          const isActive = active === t.key
          return (
            <PressableScale
              key={t.key}
              onClick={() => onChange(t.key)}
              aria-current={isActive ? 'page' : undefined}
              style={{
                position: 'relative',
                display: 'flex', alignItems: 'center', gap: 'var(--space-sm)',
                padding: '11px var(--space-sm)', borderRadius: 'var(--radius-md)',
                background: isActive ? 'var(--accent-subtle)' : 'transparent',
                border: 'none', textAlign: 'left', flexShrink: 0,
                color: isActive ? 'var(--text)' : 'var(--text-secondary)',
                transition: 'background var(--motion-base), color var(--motion-base)'
              }}
            >
              {/* Barra ativa vertical em degradê */}
              <span
                style={{
                  position: 'absolute', left: -8, top: 8, bottom: 8, width: 3, borderRadius: 999,
                  background: isActive ? 'var(--brand-gradient)' : 'transparent',
                  transition: 'background var(--motion-base)'
                }}
              />
              <NavIcon name={t.icon} />
              <span className="t-bodyEmphasis">{t.label}</span>
            </PressableScale>
          )
        })}
      </div>

      {/* Rodapé (faixa fixa) */}
      <div style={{ padding: 'var(--space-sm) var(--space-md) var(--space-lg)', borderTop: '1px solid var(--border)', flexShrink: 0 }}>
        <span className="t-microLabel uppercase tter">{footer || 'Atlas Estudos · local-first'}</span>
      </div>
    </nav>
  )
}
