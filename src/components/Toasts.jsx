import { useEffect } from 'react'
import CategoryGlyph from './CategoryGlyph.jsx'
import { MetaLabel } from './primitives.jsx'

/**
 * Host de notificações in-app (ESPEC §4.6 / §7.6). Fila única vinda do store:
 * - `achievement`: badge "acende" no degradê musgo→anil (momento especial).
 * - `message`: aviso efêmero (ex.: "+N XP. Bom foco.").
 *
 * Posição: no telefone, topo-centro (acima do conteúdo). No desktop (≥900px),
 * canto inferior-direito da janela — convenção de toast, longe da SideRail e do
 * centro da tela (corrige a posição "no meio da tela" que havia antes).
 */
const DURATION = { achievement: 3600, message: 2400 }

function Toast({ toast, onDone }) {
  useEffect(() => {
    const t = setTimeout(onDone, DURATION[toast.type] ?? 2600)
    return () => clearTimeout(t)
  }, [toast, onDone])

  if (toast.type === 'achievement') {
    const a = toast.achievement
    return (
      <div className="toast toast-achievement card" role="status">
        <div className="toast-badge">
          <CategoryGlyph shape={a.glyph || 'star'} active size={26} />
        </div>
        <div style={{ minWidth: 0 }}>
          <MetaLabel>Você desbloqueou</MetaLabel>
          <div className="t-cardTitle" style={{ marginTop: 2 }}>{a.title}</div>
        </div>
      </div>
    )
  }
  return (
    <div className="toast toast-message" role="status">
      <span className="t-bodyEmphasis">{toast.message}</span>
    </div>
  )
}

export default function ToastHost({ toasts, onDismiss }) {
  if (!toasts?.length) return null
  return (
    <div className="toast-host" aria-live="polite">
      {toasts.map((t) => (
        <Toast key={t.id} toast={t} onDone={() => onDismiss(t.id)} />
      ))}
    </div>
  )
}
