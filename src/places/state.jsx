import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db.js'
import { useApp } from '../state/store.jsx'
import { allPlaces, syncAchievements, pullPlaces, scheduleSync } from './db/places-repo.js'
import { buildCategoryMap } from './lib/categories.js'
import { buildSubtypeMap } from './lib/subtypes.js'
import { PLACE_ACHIEVEMENTS } from './lib/achievements.js'
import { currentPosition } from './lib/distance.js'

/**
 * Estado do app Lugares.
 *
 * Fica separado do `store.jsx` do Atlas de propósito: o hub carrega Lugares sob
 * demanda (React.lazy), e pendurar o estado dele no store global faria o Atlas
 * Estudos pagar por esse código na abertura — que é justamente o que a divisão
 * em dois apps existe para evitar.
 *
 * O que É compartilhado com o Atlas vem do `useApp()`: tema, toasts e o gesto
 * de sincronizar. Dois sistemas de aviso na mesma tela seriam dois desenhos
 * diferentes para a mesma coisa.
 */
const Ctx = createContext(null)
export const usePlaces = () => useContext(Ctx)

/** Aba inicial e pilha de telas. A pilha é local ao app — sair para o hub e voltar reabre onde estava. */
export function PlacesProvider({ children }) {
  const { notify, theme } = useApp()
  const [tab, setTabState] = useState('explore')
  const [stack, setStack] = useState([])
  const [userLocation, setUserLocation] = useState(null)

  // Leituras vivas: qualquer escrita no Dexie redesenha a tela sozinha, sem
  // "recarregar ao focar" (o `useFocusEffect` que o app nativo precisava ter em
  // toda tela, e que era a origem das listas desatualizadas).
  const places = useLiveQuery(() => allPlaces(), [], null)
  const lists = useLiveQuery(() => db.place_lists.toArray(), [], null)
  const customCategories = useLiveQuery(() => db.place_categories.toArray(), [], null)
  const customSubtypes = useLiveQuery(() => db.place_subtypes.toArray(), [], null)
  const unlocked = useLiveQuery(() => db.place_achievements.toArray(), [], null)

  const catMap = useMemo(() => buildCategoryMap(customCategories || []), [customCategories])
  // Indice id -> subtipo de TODAS as categorias (embutidos + criados a mao).
  // Vive aqui, e nao em cada tela, porque o rotulo do subtipo aparece no cartao,
  // na ficha, no filtro e no formulario — quatro leituras do mesmo dado.
  const subtypeMap = useMemo(() => buildSubtypeMap(customSubtypes || []), [customSubtypes])
  const isDark = useMemo(() => {
    if (theme === 'dark') return true
    if (theme === 'light') return false
    return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches
  }, [theme])

  const ready = places != null && lists != null && customCategories != null

  // Desce o que outro dispositivo gravou, uma vez ao abrir o app.
  useEffect(() => {
    pullPlaces().catch(() => {})
  }, [])

  /**
   * Localização: pedida UMA vez, sem bloquear nada.
   *
   * O app nativo pedia a permissão na abertura do mapa. Na web o prompt do
   * navegador é mais intrusivo, então aqui ela só é buscada se já tiver sido
   * concedida antes — os filtros "perto de mim" pedem explicitamente quando a
   * pessoa os aciona.
   */
  useEffect(() => {
    if (!navigator.permissions?.query) return
    navigator.permissions.query({ name: 'geolocation' })
      .then((p) => { if (p.state === 'granted') currentPosition().then(setUserLocation) })
      .catch(() => {})
  }, [])

  const requestLocation = useCallback(async () => {
    const pos = await currentPosition()
    if (pos) setUserLocation(pos)
    else notify('Não consegui pegar sua localização. Verifique a permissão do navegador.')
    return pos
  }, [notify])

  /**
   * Confere conquistas quando os dados mudam e avisa só as NOVAS.
   * O app nativo só conferia ao abrir a tela de conquistas — quem nunca entrava
   * lá nunca desbloqueava nada.
   */
  useEffect(() => {
    if (!places?.length) return
    syncAchievements(places).then(({ fresh }) => {
      for (const id of fresh) {
        const def = PLACE_ACHIEVEMENTS.find((a) => a.id === id)
        if (def) notify(`Conquista desbloqueada: ${def.title}`)
      }
    }).catch(() => {})
  }, [places, notify])

  const setTab = useCallback((next) => {
    setStack([])           // trocar de aba fecha o que estiver empilhado — mesma
    setTabState(next)      // regra do `setTab` do Atlas, pelo mesmo motivo
  }, [])

  const push = useCallback((screen, params = {}) => setStack((s) => [...s, { screen, params }]), [])
  const back = useCallback(() => setStack((s) => s.slice(0, -1)), [])
  const replace = useCallback((screen, params = {}) => setStack((s) => [...s.slice(0, -1), { screen, params }]), [])
  const resetTo = useCallback((screen, params = {}) => setStack([{ screen, params }]), [])

  const value = {
    tab, setTab,
    stack, push, back, replace, resetTo,
    top: stack[stack.length - 1] || null,
    places: places || [],
    lists: lists || [],
    customCategories: customCategories || [],
    customSubtypes: customSubtypes || [],
    subtypeMap,
    unlockedAchievements: unlocked || [],
    catMap, isDark, ready, notify,
    userLocation, requestLocation,
    scheduleSync
  }
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

/** Todas as tags já usadas — alimenta as sugestões do campo de tags. */
export function useAllTags(places) {
  return useMemo(() => {
    const set = new Set()
    for (const p of places) for (const t of p.tags || []) set.add(t)
    return [...set].sort((a, b) => a.localeCompare(b, 'pt-BR'))
  }, [places])
}
