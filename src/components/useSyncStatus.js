import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { useApp } from '../state/store.jsx'
import { db } from '../db/db.js'

/**
 * Estado da sincronização para a navegação (rodapé da trilha, canto do header).
 * `state` é o que o ponto de status desenha: 'ok' | 'pending' | 'offline' | 'syncing'.
 */
export function useSyncStatus() {
  const { syncNow, syncing } = useApp()
  const pending = useLiveQuery(() => db.outbox.count(), [], 0)
  const [online, setOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true)
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])

  const state = syncing ? 'syncing' : !online ? 'offline' : pending > 0 ? 'pending' : 'ok'
  const label = {
    syncing: 'Sincronizando…',
    offline: 'Offline',
    pending: `${pending} ${pending === 1 ? 'pendente' : 'pendentes'}`,
    ok: 'Sincronizado'
  }[state]
  return { state, label, pending, online, syncing, syncNow }
}
