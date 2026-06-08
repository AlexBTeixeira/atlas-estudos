import { createContext, useContext, useEffect, useState, useCallback } from 'react'
import { db, uid, ensureGamification, getSetting, setSetting } from '../db/db.js'
import { pullFromServer } from '../db/repo.js'
import { localDayKey } from '../lib/time.js'
import { splitReminders, reminderMessage } from '../lib/tasks.js'

/**
 * Estado global leve (sem libs pesadas): navegação por abas + overlays,
 * tema, fila de celebrações de conquistas, e bootstrap do banco local.
 */
const Ctx = createContext(null)
export const useApp = () => useContext(Ctx)

export function AppProvider({ children }) {
  const [tab, setTab] = useState('today')
  const [overlay, setOverlay] = useState(null) // { type: 'course'|'note', id }
  const [theme, setTheme] = useState('auto')
  const [headerNav, setHeaderNavState] = useState(false) // desktop: navegação em header no topo (vs. trilha lateral)
  const [toasts, setToasts] = useState([]) // fila unificada: conquistas + avisos efêmeros
  const [needsAuth, setNeedsAuth] = useState(false) // 401 do Worker (token ausente/ inválido)
  const [ready, setReady] = useState(false)

  // Bootstrap: garante gamificação e tema; sobe pendências e baixa do servidor.
  useEffect(() => {
    (async () => {
      await ensureGamification()
      const t = await getSetting('theme', 'auto')
      setTheme(t)
      const nav = await getSetting('nav_layout', 'side')
      setHeaderNavState(nav === 'header')
      setReady(true)
      pullFromServer() // push pendências + pull (descida) → persistência multi-dispositivo
    })()
  }, [])

  // Re-sincroniza ao reconectar e ao voltar o foco para a aba (ver dados de outro aparelho).
  useEffect(() => {
    const sync = () => pullFromServer()
    const onVisible = () => { if (document.visibilityState === 'visible') pullFromServer() }
    window.addEventListener('online', sync)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener('online', sync)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])

  // Estado de autorização do Worker (dispara banner quando o token falta/expira).
  useEffect(() => {
    const block = () => setNeedsAuth(true)
    const clear = () => setNeedsAuth(false)
    window.addEventListener('atlas:unauthorized', block)
    window.addEventListener('atlas:authorized', clear)
    return () => {
      window.removeEventListener('atlas:unauthorized', block)
      window.removeEventListener('atlas:authorized', clear)
    }
  }, [])

  // Aplica tema no <html data-theme>.
  useEffect(() => {
    const root = document.documentElement
    if (theme === 'auto') root.removeAttribute('data-theme')
    else root.setAttribute('data-theme', theme)
  }, [theme])

  const changeTheme = useCallback(async (t) => {
    setTheme(t)
    await setSetting('theme', t)
  }, [])

  const setHeaderNav = useCallback(async (on) => {
    setHeaderNavState(on)
    await setSetting('nav_layout', on ? 'header' : 'side')
  }, [])

  // Toasts (uma fila só): conquistas "acendem" (momento especial) e avisos efêmeros (ex.: "+N XP").
  const dismissToast = useCallback((id) => setToasts((q) => q.filter((t) => t.id !== id)), [])
  const celebrate = useCallback((achievements) => {
    if (!achievements?.length) return
    setToasts((q) => [...q, ...achievements.map((a) => ({ id: uid(), type: 'achievement', achievement: a }))])
  }, [])
  const notify = useCallback((message) => {
    if (!message) return
    setToasts((q) => [...q, { id: uid(), type: 'message', message }])
  }, [])

  // Lembrete in-app de tarefas atrasadas / vencendo nos próximos dias. Deduplicado
  // por dia (setting `last_task_reminder`) para não repetir a cada foco/abertura.
  const runTaskReminders = useCallback(async () => {
    try {
      const todayKey = localDayKey()
      if (await getSetting('last_task_reminder', null) === todayKey) return
      const msg = reminderMessage(splitReminders(await db.tasks.toArray(), todayKey))
      if (!msg) return
      notify(msg)
      await setSetting('last_task_reminder', todayKey)
    } catch {}
  }, [notify])

  // Dispara ao abrir (dá folga p/ o pull do bootstrap trazer tarefas) e ao voltar o foco.
  useEffect(() => {
    if (!ready) return
    const t = setTimeout(() => runTaskReminders(), 800)
    const onVisible = () => { if (document.visibilityState === 'visible') runTaskReminders() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { clearTimeout(t); document.removeEventListener('visibilitychange', onVisible) }
  }, [ready, runTaskReminders])

  const openCourse = useCallback((id) => setOverlay({ type: 'course', id }), [])
  const openNote = useCallback((id) => setOverlay({ type: 'note', id }), [])
  const closeOverlay = useCallback(() => setOverlay(null), [])
  const goSession = useCallback(() => setTab('session'), [])

  const value = {
    tab, setTab, overlay, openCourse, openNote, closeOverlay, goSession,
    theme, changeTheme, headerNav, setHeaderNav,
    toasts, celebrate, notify, dismissToast, needsAuth, ready, db
  }
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
