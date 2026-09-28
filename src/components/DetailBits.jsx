import { useEffect, useRef, useState } from 'react'
import { toggleTaskDone } from '../db/repo.js'
import { dueMetaLabel, dueBucket, taskKindLabel, formatDateKey } from '../lib/tasks.js'
import { MetaLabel, PressableScale } from './primitives.jsx'

/**
 * Peças das telas-painel de detalhe (curso e disciplina) — as duas precisam
 * parecer a mesma tela com conteúdos diferentes, então compartilham as peças
 * em vez de copiá-las. Estilos em `styles/course.css` (prefixo `cd-`).
 */

export function Stat({ label, value, alert = false }) {
  return (
    <div className="cd-stat" data-alert={alert || undefined}>
      <span className="cd-stat-value">{value}</span>
      <span className="t-microLabel uppercase cd-stat-label">{label}</span>
    </div>
  )
}

export function SectionHead({ title, count, action }) {
  return (
    <div className="cd-head">
      <h2 className="cd-title">
        {title}
        {count != null && <span className="cd-count">{count}</span>}
      </h2>
      {action}
    </div>
  )
}

export function AddButton({ onClick, children }) {
  return (
    <PressableScale onClick={onClick} className="cd-add" aria-label={`Adicionar ${String(children).toLowerCase()}`}>
      <span aria-hidden="true">+</span> {children}
    </PressableScale>
  )
}

/** Vazio que já é o caminho para preencher: o toque no próprio vazio cria. */
export function EmptyAdd({ onClick, children }) {
  return (
    <PressableScale onClick={onClick} className="cd-empty-add">
      <span className="cd-empty-plus" aria-hidden="true">+</span>
      <span>{children}</span>
    </PressableScale>
  )
}

export function TaskRow({ t, onEdit }) {
  const isDone = t.status === 'done'
  const bucket = isDone ? 'done' : dueBucket(t.due_date)
  return (
    <div className="cd-row cd-task" data-done={isDone || undefined}>
      <PressableScale onClick={() => toggleTaskDone(t.id)} aria-label={isDone ? 'Reabrir' : 'Concluir'} className="task-check" data-done={isDone || undefined}>
        {isDone && <CheckIcon size={14} />}
      </PressableScale>
      <PressableScale as="div" onClick={onEdit} className="cd-row-body cd-task-body" role="button" tabIndex={0}
        onKeyDown={(e) => { if (e.key === 'Enter') onEdit() }}>
        <div className="t-bodyEmphasis cd-task-title">{t.title}</div>
        {taskKindLabel(t.kind) && <MetaLabel>{taskKindLabel(t.kind)}</MetaLabel>}
      </PressableScale>
      {/* Concluída não está "atrasada": mostra só a data que tinha. */}
      <span className="cd-due" data-bucket={bucket}>{isDone ? (t.due_date ? formatDateKey(t.due_date) : '') : dueMetaLabel(t.due_date)}</span>
    </div>
  )
}

/**
 * Rola a área da tela até a seção `cd-<key>`, descontando a faixa de atalhos
 * quando ela está à vista (no desktop ela some e o desconto é zero).
 */
export function scrollToSection(key) {
  const el = document.getElementById(`cd-${key}`)
  const scroller = el?.closest('.scroll-area')
  if (!el || !scroller) return false
  const nav = scroller.querySelector('.cd-nav')
  const navH = nav && nav.offsetParent ? nav.offsetHeight : 0
  const top = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - navH - 12
  scroller.scrollTo({ top, behavior: 'smooth' })
  return true
}

/**
 * Faixa de atalhos de seção, fixa no topo da rolagem. Destaca a seção visível
 * (medida pela posição, porque a ordem visual difere da ordem do DOM).
 */
export function SectionNav({ keys, labels }) {
  const ref = useRef(null)
  const [active, setActive] = useState(keys[0])
  useEffect(() => {
    const scroller = ref.current?.closest('.scroll-area')
    if (!scroller) return
    let raf = 0
    function onScroll() {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => {
        const navBottom = ref.current.getBoundingClientRect().bottom + 16
        let current = keys[0]
        for (const k of keys) {
          const el = document.getElementById(`cd-${k}`)
          if (el && el.getBoundingClientRect().top <= navBottom) current = k
        }
        // No fim da rolagem, a última seção vence mesmo que seja curta.
        if (scroller.scrollTop > 0 && scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4) current = keys[keys.length - 1]
        setActive(current)
      })
    }
    // Mede já na montagem e a cada mudança da lista: as seções chegam aos
    // poucos (useLiveQuery), e o primeiro atalho do primeiro render não é
    // necessariamente o primeiro atalho da tela carregada.
    onScroll()
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => { scroller.removeEventListener('scroll', onScroll); cancelAnimationFrame(raf) }
  }, [keys.join('|')])

  // Mantém o atalho ativo à vista quando a faixa rola na horizontal. É
  // `scrollTo` na PRÓPRIA faixa: `scrollIntoView` rolaria também a página e
  // cancelaria a rolagem suave disparada pelo toque.
  useEffect(() => {
    const nav = ref.current
    const btn = nav?.querySelector('[data-active="true"]')
    if (!nav || !btn) return
    const left = btn.offsetLeft - (nav.clientWidth - btn.offsetWidth) / 2
    nav.scrollTo({ left: Math.max(0, left), behavior: 'smooth' })
  }, [active])

  function go(k) {
    if (scrollToSection(k)) setActive(k)
  }
  return (
    <nav ref={ref} className="cd-nav" aria-label="Seções do curso">
      {keys.map((k) => (
        <button key={k} type="button" onClick={() => go(k)} data-active={active === k ? 'true' : undefined}>{labels[k]}</button>
      ))}
    </nav>
  )
}

/* ------------------------------------------------------------------ ícones */

export function Chevron() {
  return (
    <svg className="cd-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
  )
}
export function CheckIcon({ size = 14 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 12l5 5L20 6" /></svg>
  )
}
export function PlayIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.5-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5z" /></svg>
  )
}
