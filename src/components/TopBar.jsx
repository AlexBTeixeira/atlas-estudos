import { NAV_TABS, NavIcon } from './TabBar.jsx'
import { PressableScale, Logo } from './primitives.jsx'
import { useApp } from '../state/store.jsx'
import { useSyncStatus } from './useSyncStatus.js'

/**
 * Navegação em HEADER (desktop) — alternativa à SideRail. Quando ligada em
 * Configurações (store.headerNav), substitui a trilha lateral por uma faixa no
 * topo. Só aparece no desktop (CSS .top-bar). No telefone a navegação continua
 * na TabBar.
 *
 * Três colunas: marca + troca de app | dock | status. O dock é só de ícones e o
 * item ativo se ALONGA para mostrar o nome — a faixa fica curta (7 abas cabem
 * a partir de 900px) e o rótulo que importa, o de onde se está, continua lido.
 * Os outros têm `title` e `aria-label`.
 */
export default function TopBar({ active, onChange, tabs = NAV_TABS, switcher }) {
  const { openSettings } = useApp()
  const sync = useSyncStatus()

  return (
    <header className="top-bar">
      <div className="tb-left">
        <Logo size={24} onSync={sync.syncNow} syncing={sync.syncing} />
        {switcher}
      </div>

      <nav className="tb-dock">
        {tabs.map((t) => {
          const isActive = active === t.key
          return (
            <PressableScale
              key={t.key}
              className="tb-item"
              onClick={() => onChange(t.key)}
              aria-current={isActive ? 'page' : undefined}
              aria-label={t.label}
              title={isActive ? undefined : t.label}
              // PressableScale escreve `transition` inline (só o transform do
              // toque); sem repetir a lista aqui, o alongamento do ativo pularia.
              style={{ transition: 'transform var(--motion-fast) var(--ease-out), background 300ms var(--ease-out), color var(--motion-base), padding 350ms var(--ease-out)' }}
            >
              <NavIcon name={t.icon} />
              <span className="tb-label">{t.label}</span>
            </PressableScale>
          )
        })}
      </nav>

      <div className="tb-right">
        {/* Status de conexão + fila. Clicável: sincroniza na hora (mesmo gesto do logo). */}
        <PressableScale className="tb-status" onClick={sync.syncNow} title="Sincronizar agora">
          <span className="sync-dot" data-state={sync.state} />
          <span>{sync.state === 'ok' ? 'Online' : sync.label}</span>
        </PressableScale>
        <PressableScale className="tb-icon" onClick={openSettings} aria-label="Configurações" title="Configurações">
          <NavIcon name="settings" />
        </PressableScale>
      </div>
    </header>
  )
}
