import { useEffect } from 'react'

const sheetCss = `
.sheet-backdrop {
  position: fixed; inset: 0; z-index: 50;
  background: rgba(0,0,0,0.45);
  display: flex; align-items: flex-end; justify-content: center;
  animation: sheet-fade var(--motion-base) var(--ease-out);
}
.sheet-panel {
  width: 100%; max-width: 480px;
  background: var(--surface-elevated);
  border-top-left-radius: var(--radius-xxl); border-top-right-radius: var(--radius-xxl);
  padding: var(--space-lg);
  padding-bottom: calc(var(--space-lg) + env(safe-area-inset-bottom));
  box-shadow: var(--shadow-elevated);
  animation: sheet-up var(--motion-medium) var(--ease-out);
}
.sheet-grip { width: 36px; height: 4px; border-radius: 999px; background: var(--border-strong); margin: 0 auto var(--space-md); }
@keyframes sheet-up { from { transform: translateY(100%); } to { transform: translateY(0); } }
@keyframes sheet-fade { from { opacity: 0; } to { opacity: 1; } }
/* No desktop: modal centralizado em vez de bottom sheet */
@media (min-width: 900px) {
  .sheet-backdrop { align-items: center; }
  .sheet-panel {
    max-width: 460px; border-radius: var(--radius-xl);
    padding-bottom: var(--space-lg);
    animation: sheet-pop var(--motion-medium) var(--ease-out);
  }
  .sheet-grip { display: none; }
}
@keyframes sheet-pop { from { opacity: 0; transform: translateY(12px) scale(0.98); } to { opacity: 1; transform: translateY(0) scale(1); } }
`

/** Bottom sheet (radius xxl 28). No desktop vira modal centralizado. Fecha no backdrop. */
export default function Sheet({ open, onClose, title, children }) {
  useEffect(() => {
    if (!open) return
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet-panel" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-grip" />
        {title && <h2 className="t-sectionTitle" style={{ marginTop: 0, marginBottom: 'var(--space-md)' }}>{title}</h2>}
        {children}
      </div>
      <style>{sheetCss}</style>
    </div>
  )
}
