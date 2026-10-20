import { createContext, useContext, useEffect, useState, useCallback } from 'react'
import { db, uid, ensureGamification, getSetting, setSetting } from '../db/db.js'
import { pullFromServer, syncNow as runSync } from '../db/repo.js'
import { localDayKey } from '../lib/time.js'
import { splitReminders, reminderMessage } from '../lib/tasks.js'

/**
 * Estado global leve (sem libs pesadas): navegação por abas + overlays,
 * tema, fila de celebrações de conquistas, e bootstrap do banco local.
 */
const Ctx = createContext(null)
export const useApp = () => useContext(Ctx)

export function AppProvider({ children }) {
  // Qual app do hub esta aberto: 'hub' | 'estudos' | 'lugares'. A escolha e
  // persistida em settings — reabrir o site no meio da semana deve cair onde a
  // pessoa estava, nao no menu.
  const [app, setAppState] = useState('hub')
  const [tab, setTabState] = useState('today')
  // Pilha de telas sobrepostas ({ type: 'course'|'discipline'|'note', id }).
  // Pilha, e não uma só: do programa se abre a disciplina e dela a nota —
  // voltar da nota tem de cair na disciplina, não na lista de Cursos.
  const [overlayStack, setOverlayStack] = useState([])
  const overlay = overlayStack[overlayStack.length - 1] || null
  const setOverlay = useCallback((v) => setOverlayStack(v ? [v] : []), [])
  const [theme, setTheme] = useState('auto')
  const [headerNav, setHeaderNavState] = useState(false) // desktop: navegação em header no topo (vs. trilha lateral)
  // Trilha lateral recolhida (só ícones). Mora aqui, e não na SideRail, porque a
  // trilha é remontada a cada troca de app: lida lá, ela piscaria aberta antes de
  // o setting chegar do Dexie.
  const [railCollapsed, setRailCollapsedState] = useState(false)
  const [toasts, setToasts] = useState([]) // fila unificada: conquistas + avisos efêmeros
  const [needsAuth, setNeedsAuth] = useState(false) // 401 do Worker (token ausente/ inválido)
  const [ready, setReady] = useState(false)
  const [syncing, setSyncing] = useState(false) // sincronização sob demanda em andamento
  // Configurações do Atlas (tema, navegação, sync, token): uma CAMADA sobre o
  // app aberto, e não uma aba. Configuração é desvio, não destino — e como ela
  // vale para os dois apps, ela mora aqui e não na navegação de nenhum deles.
  const [settingsOpen, setSettingsOpen] = useState(false)

  // Bootstrap: garante gamificação e tema; sobe pendências e baixa do servidor.
  useEffect(() => {
    (async () => {
      await ensureGamification()
      const t = await getSetting('theme', 'auto')
      setTheme(t)
      const nav = await getSetting('nav_layout', 'side')
      setHeaderNavState(nav === 'header')
      setRailCollapsedState((await getSetting('rail_collapsed', 'no')) === 'yes')
      const lastApp = await getSetting('last_app', 'hub')
      setAppState(lastApp === 'lugares' || lastApp === 'estudos' ? lastApp : 'hub')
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

  const setRailCollapsed = useCallback(async (on) => {
    setRailCollapsedState(on)
    await setSetting('rail_collapsed', on ? 'yes' : 'no')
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

  /**
   * Sincronizar AGORA — o duplo clique no logo (e o botão de Configurações).
   *
   * O app já sincroniza sozinho no boot, ao reconectar e ao voltar o foco; isto
   * existe para o momento em que se está olhando para a tela e querendo ter
   * certeza. Por isso ele SEMPRE responde alguma coisa: subiu N, ficou travado,
   * está offline. Um sync silencioso é indistinguível de um sync que não rodou.
   */
  const syncNow = useCallback(async () => {
    if (syncing) return
    if (!navigator.onLine) { notify('Sem conexão. Tudo continua salvo aqui e sobe quando voltar.'); return }
    setSyncing(true)
    try {
      const r = await runSync()
      if (r?.skipped) { notify('Sincronização já em andamento…'); return }
      if (r?.offline || r?.pullFailed) { notify('Servidor inalcançável agora. Nada foi perdido — tenta de novo depois.'); return }
      if (r?.stuck) {
        notify(`${r.sent || 0} enviados · ${r.stuck} travados. Veja o motivo em Mais → Sincronização.`)
      } else if (r?.sent) {
        notify(`Sincronizado · ${r.sent} ${r.sent === 1 ? 'alteração enviada' : 'alterações enviadas'}.`)
      } else {
        notify('Sincronizado. Nada pendente.')
      }
    } catch (e) {
      notify('Falha ao sincronizar: ' + (e?.message || e))
    } finally { setSyncing(false) }
  }, [syncing, notify])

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

  // Abrir empilha; abrir a MESMA tela que já está no topo não duplica.
  const pushOverlay = useCallback((next) => setOverlayStack((st) => {
    const top = st[st.length - 1]
    if (top && top.type === next.type && top.id === next.id) return st
    return [...st, next].slice(-8)
  }), [])
  const openCourse = useCallback((id) => pushOverlay({ type: 'course', id }), [pushOverlay])
  const openDiscipline = useCallback((id) => pushOverlay({ type: 'discipline', id }), [pushOverlay])
  const openNote = useCallback((id) => pushOverlay({ type: 'note', id }), [pushOverlay])
  const closeOverlay = useCallback(() => setOverlayStack((st) => st.slice(0, -1)), [])

  /**
   * Trocar de aba SEMPRE fecha o overlay aberto (detalhe de curso/nota).
   * Sem isto, o overlay continua por cima da tela nova: os botões da navegação
   * respondem, mas a tela parece não mudar — era o bug de "não consigo trocar
   * de tela dependendo do que está aberto".
   */
  const setTab = useCallback((next) => {
    setOverlay(null)
    setTabState(next)
  }, [])

  const goSession = useCallback(() => setTab('session'), [setTab])

  /**
   * Troca de app. Fecha qualquer overlay (mesma razao do `setTab`: um detalhe de
   * nota por cima do app de Lugares seria uma tela que nao responde) e lembra a
   * escolha para a proxima abertura.
   */
  const setApp = useCallback(async (next) => {
    setOverlay(null)
    setAppState(next)
    await setSetting('last_app', next)
  }, [])

  /** Volta ao hub SEM gravar: o hub e passagem, nao destino — reabrir o site
   *  deve devolver o app em que se estava trabalhando. */
  const goHub = useCallback(() => {
    setOverlay(null)
    setAppState('hub')
  }, [])

  const openSettings = useCallback(() => setSettingsOpen(true), [])
  const closeSettings = useCallback(() => setSettingsOpen(false), [])

  const value = {
    app, setApp, goHub,
    settingsOpen, openSettings, closeSettings,
    tab, setTab, overlay, openCourse, openDiscipline, openNote, closeOverlay, goSession,
    theme, changeTheme, headerNav, setHeaderNav, railCollapsed, setRailCollapsed,
    toasts, celebrate, notify, dismissToast, needsAuth, ready, db,
    syncNow, syncing
  }
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
