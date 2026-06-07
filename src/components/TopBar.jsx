import { useEffect, useState } from 'react'
import { NAV_TABS, NavIcon } from './TabBar.jsx'
import { PressableScale, Logo, MetaLabel } from './primitives.jsx'

/**
 * Navegação em HEADER (desktop) — alternativa à SideRail. Quando ligada em
 * Configurações (store.headerNav), substitui a trilha lateral por uma faixa no
 * topo com a marca, os itens de navegação (horizontais) e o status de conexão.
 * Só aparece no desktop (CSS .top-bar). No telefone a navegação continua na TabBar.
 */
export default function TopBar({ active, onChange }) {
  const [online, setOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true)
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])

  return (
    <header className="top-bar">
      <Logo size={20} />

      <nav className="top-bar-nav">
        {NAV_TABS.map((t) => {
          const isActive = active === t.key
          return (
            <PressableScale
              key={t.key}
              onClick={() => onChange(t.key)}
              aria-current={isActive ? 'page' : undefined}
              style={{
                position: 'relative',
                display: 'inline-flex', alignItems: 'center', gap: 'var(--space-xs)',
                padding: '8px 12px', borderRadius: 'var(--radius-md)',
                background: isActive ? 'var(--accent-subtle)' : 'transparent',
                border: 'none',
                color: isActive ? 'var(--text)' : 'var(--text-secondary)',
                transition: 'background var(--motion-base), color var(--motion-base)'
              }}
            >
              {/* Barra ativa horizontal em degradê (espelha a TabBar) */}
              <span
                style={{
                  position: 'absolute', left: 10, right: 10, bottom: -1, height: 3, borderRadius: 999,
                  background: isActive ? 'var(--brand-gradient)' : 'transparent',
                  transition: 'background var(--motion-base)'
                }}
              />
              <NavIcon name={t.icon} />
              <span className="t-bodyEmphasis">{t.label}</span>
            </PressableScale>
          )
        })}
      </nav>

      <div style={{ flex: 1 }} />
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--space-xs)' }}>
        <span style={{ width: 8, height: 8, borderRadius: 999, background: online ? 'var(--brand-fallback)' : 'var(--text-tertiary)' }} />
        <MetaLabel>{online ? 'ONLINE' : 'OFFLINE'}</MetaLabel>
      </span>
    </header>
  )
}
