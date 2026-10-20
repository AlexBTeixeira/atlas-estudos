import { useEffect, useRef, useState } from 'react'
import { PressableScale, MetaLabel } from '../components/primitives.jsx'
import CategoryGlyph from '../components/CategoryGlyph.jsx'
import { NavIcon } from '../components/TabBar.jsx'
import { useApp } from '../state/store.jsx'
import { APPS, appById } from './apps.js'

/**
 * Troca de app.
 *
 * Fica ao lado da marca, e não dentro de "Mais", porque é a pergunta ANTERIOR à
 * navegação: escolher entre Estudos e Lugares vem antes de escolher entre Hoje
 * e Revisão. Enfiá-la numa tela de configurações a transformaria numa opção.
 *
 * O logo continua sendo só o gesto de sincronizar (duplo clique). Empilhar
 * "clique = hub" nele exigiria esperar pelo duplo clique antes de navegar, e
 * um atraso de 250 ms em toda troca de app é caro demais para economizar um
 * botão.
 */
export function AppSwitcher({ variant = 'rail' }) {
  const { app, setApp, goHub, openSettings } = useApp()
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  const current = appById(app)

  useEffect(() => {
    if (!open) return
    const onDown = (e) => { if (!ref.current?.contains(e.target)) setOpen(false) }
    const onKey = (e) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div ref={ref} className={`app-switcher app-switcher-${variant}`}>
      <PressableScale
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${current.name} — trocar de app`}
        title={variant === 'rail' ? 'Trocar de app' : undefined}
        className="app-switcher-trigger"
      >
        {/* Na trilha o glifo do app já está na marca, logo acima; aqui fica só o nome. */}
        {variant === 'bar' && <span className="app-switcher-slash" aria-hidden="true">/</span>}
        <span className="app-switcher-name">
          <span className="clamp-1" style={{ display: 'block' }}>{current.name}</span>
          {variant === 'rail' && <span className="app-switcher-sub">Trocar de app</span>}
        </span>
        <span className="app-switcher-caret" data-open={open ? '' : undefined}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M7 10l5 5 5-5" />
          </svg>
        </span>
      </PressableScale>

      {open && (
        <div className="app-switcher-menu" role="menu">
          {APPS.map((a) => (
            <PressableScale
              key={a.id}
              role="menuitem"
              onClick={() => { setApp(a.id); setOpen(false) }}
              data-active={a.id === app ? '' : undefined}
            >
              <span className="app-switcher-mark"><CategoryGlyph shape={a.shape} size={15} active={a.id === app} /></span>
              <span style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
                <span className="t-bodyEmphasis" style={{ display: 'block' }}>{a.name}</span>
                <MetaLabel micro>{a.tagline}</MetaLabel>
              </span>
            </PressableScale>
          ))}
          <div className="divider" />
          <PressableScale role="menuitem" onClick={() => { goHub(); setOpen(false) }}>
            <span className="app-switcher-mark"><NavIcon name="hub" /></span>
            <span className="t-bodyEmphasis" style={{ flex: 1, textAlign: 'left' }}>Ver o hub</span>
          </PressableScale>
          {/* As configurações que valem para os DOIS apps entram por aqui, pelo
              mesmo gesto que troca de app: as duas perguntas são anteriores à
              navegação de qualquer um deles. */}
          <PressableScale role="menuitem" onClick={() => { openSettings(); setOpen(false) }}>
            <span className="app-switcher-mark"><NavIcon name="settings" /></span>
            <span style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
              <span className="t-bodyEmphasis" style={{ display: 'block' }}>Configurações</span>
              <MetaLabel micro>Tema, navegação, sincronização</MetaLabel>
            </span>
          </PressableScale>
        </div>
      )}
    </div>
  )
}

/**
 * Barra fina de troca de app no telefone.
 *
 * No celular não há trilha lateral, e as abas de baixo pertencem ao app aberto.
 * Sem esta faixa, voltar ao hub exigiria entrar em "Mais" — dois toques para o
 * gesto mais frequente de um hub. São 34px, sem borda pesada e sem sombra.
 */
export function AppSwitcherBar() {
  const { app, goHub } = useApp()
  const current = appById(app)
  return (
    <div className="app-bar">
      <PressableScale onClick={goHub} aria-label="Voltar ao hub" className="app-bar-back">
        <NavIcon name="hub" />
      </PressableScale>
      <span className="app-bar-title">
        <span className="t-meta uppercase tsec">Atlas</span>
        <span className="t-meta tter" aria-hidden="true">/</span>
        <span className="t-meta uppercase">{current.name}</span>
      </span>
      <span className="app-bar-mark"><CategoryGlyph shape={current.shape} size={13} /></span>
    </div>
  )
}
