import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { NAV_TABS, NavIcon } from './TabBar.jsx'
import { PressableScale, Logo, MetaLabel } from './primitives.jsx'
import { useApp } from '../state/store.jsx'
import { db } from '../db/db.js'

/**
 * Navegação em HEADER (desktop) — alternativa à SideRail. Quando ligada em
 * Configurações (store.headerNav), substitui a trilha lateral por uma faixa no
 * topo com a marca, os itens de navegação (horizontais) e o status de conexão.
 * Só aparece no desktop (CSS .top-bar). No telefone a navegação continua na TabBar.
 */
export default function TopBar({ active, onChange, tabs = NAV_TABS, switcher }) {
  const { syncNow, syncing } = useApp()
  const pending = useLiveQuery(() => db.outbox.count(), [], 0)
  const [online, setOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true)
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])

  return (
    <header className="top-bar">
      <Logo size={20} onSync={syncNow} syncing={syncing} />
      {switcher}

      <nav className="top-bar-nav">
        {tabs.map((t) => {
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
      {/* Status de conexão + fila. Clicável: sincroniza na hora (mesmo gesto do logo). */}
      <PressableScale
        onClick={syncNow}
        title="Sincronizar agora"
        style={{
          display: 'inline-flex', alignItems: 'center', gap: 'var(--space-xs)',
          background: 'transparent', border: 'none', padding: '6px 8px', borderRadius: 'var(--radius-md)'
        }}
      >
        <span style={{ width: 8, height: 8, borderRadius: 999, background: online ? 'var(--brand-fallback)' : 'var(--text-tertiary)' }} />
        <MetaLabel>
          {syncing ? 'SINCRONIZANDO…' : !online ? 'OFFLINE' : pending > 0 ? `${pending} PENDENTES` : 'ONLINE'}
        </MetaLabel>
      </PressableScale>
    </header>
  )
}
