import { useLayoutEffect, useRef, useState } from 'react'
import { PressableScale, Logo } from './primitives.jsx'
import CategoryGlyph from './CategoryGlyph.jsx'
import { NAV_TABS, NavIcon } from './TabBar.jsx'
import { useApp } from '../state/store.jsx'
import { appById } from '../hub/apps.js'
import { useSyncStatus } from './useSyncStatus.js'

/**
 * Navegação lateral — só no desktop (CSS .side-rail). No telefone, a navegação
 * é a TabBar inferior. Estrutura em três faixas: marca (fixa), lista de
 * navegação (ROLÁVEL — não corta em telas baixas) e rodapé (fixo).
 *
 * Linguagem "cartografia": curvas de nível no fundo e coordenadas sob a marca
 * assumem o Atlas como atlas. O item ativo é um ladrilho em degradê com um
 * realce que DESLIZA entre os itens (`.rail-ind`, medido do item ativo).
 *
 * Recolhível (só ícones, 76px). A escolha é um setting (`rail_collapsed`) e
 * mora no store: a trilha é remontada a cada troca de app.
 */
export default function SideRail({ active, onChange, tabs = NAV_TABS, switcher }) {
  const { app, railCollapsed, setRailCollapsed } = useApp()
  const sync = useSyncStatus()
  const listRef = useRef(null)
  const [ind, setInd] = useState(null)

  // Re-mede também quando a lista muda de tamanho: a trilha monta escondida
  // (display:none abaixo de 900px) e só ganha medidas quando a janela alarga.
  useLayoutEffect(() => {
    const list = listRef.current
    if (!list) return
    const measure = () => {
      const el = list.querySelector('[aria-current="page"]')
      setInd(el && el.offsetHeight ? { top: el.offsetTop, height: el.offsetHeight } : null)
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(list)
    return () => ro.disconnect()
  }, [active, tabs])

  return (
    <nav className="side-rail" data-collapsed={railCollapsed ? '' : undefined}>
      <div className="rail-bg" aria-hidden="true"><Contours /></div>

      <div className="rail-head">
        <span
          className="rail-mark"
          onDoubleClick={sync.syncNow}
          title="Duplo clique para sincronizar agora"
        >
          <CategoryGlyph shape={appById(app).shape} size={14} strokeWidth={1.9} />
        </span>
        <span className="rail-fade"><Logo size={23} onSync={sync.syncNow} syncing={sync.syncing} /></span>
      </div>
      <div className="rail-coord rail-fade" aria-hidden="true"><span>30°03′S</span><span>51°10′O</span></div>

      {/* Troca de app. Fica logo abaixo da marca porque é a pergunta anterior a
          "qual tela": no hub, escolher o app vem antes de escolher a seção. */}
      {switcher}

      <div className="rail-nav" ref={listRef}>
        <span
          className="rail-ind"
          style={ind ? { transform: `translateY(${ind.top}px)`, height: ind.height } : { opacity: 0 }}
        />
        {tabs.map((t) => {
          const isActive = active === t.key
          return (
            <PressableScale
              key={t.key}
              className="rail-item"
              onClick={() => onChange(t.key)}
              aria-current={isActive ? 'page' : undefined}
              aria-label={t.label}
              title={railCollapsed ? t.label : undefined}
              style={{ transition: 'transform var(--motion-fast) var(--ease-out), color var(--motion-base)' }}
            >
              <span className="rail-tile"><NavIcon name={t.icon} /></span>
              <span className="rail-label">{t.label}</span>
            </PressableScale>
          )
        })}
      </div>

      <div className="rail-foot">
        <PressableScale className="rail-sync" onClick={sync.syncNow} title={`${sync.label} — sincronizar agora`}>
          <span className="sync-dot" data-state={sync.state} />
          <span className="rail-label">{sync.label}</span>
        </PressableScale>
        <span className="rail-scale rail-fade" aria-hidden="true"><i /><i /><i /><i /></span>
        <PressableScale
          className="rail-collapse"
          onClick={() => setRailCollapsed(!railCollapsed)}
          aria-label={railCollapsed ? 'Expandir menu' : 'Recolher menu'}
          title={railCollapsed ? 'Expandir menu' : 'Recolher menu'}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
            <path d="M9 4.5v15" />
            <path d={railCollapsed ? 'M13 10l2 2-2 2' : 'M15 10l-2 2 2 2'} />
          </svg>
        </PressableScale>
      </div>
    </nav>
  )
}

/** Curvas de nível — desenho fixo (determinístico), não muda entre renders. */
const CONTOURS = (() => {
  const w = 248, h = 700, cx = w * 0.7, cy = h * 0.1
  const lines = []
  for (let k = 1; k <= 14; k++) {
    const r = k * 26
    const pts = []
    for (let a = 0; a <= 64; a++) {
      const t = (a / 64) * Math.PI * 2
      const wob = 1 + 0.1 * Math.sin(3 * t + k * 0.7) + 0.06 * Math.cos(5 * t - k * 0.4)
      pts.push(`${(cx + Math.cos(t) * r * 1.25 * wob).toFixed(1)},${(cy + Math.sin(t) * r * wob).toFixed(1)}`)
    }
    lines.push(pts.join(' '))
  }
  return lines
})()

function Contours() {
  return (
    <svg viewBox="0 0 248 700" preserveAspectRatio="xMaxYMin slice" fill="none" stroke="currentColor" strokeWidth="1">
      {CONTOURS.map((p, i) => <polyline key={i} points={p} />)}
    </svg>
  )
}
