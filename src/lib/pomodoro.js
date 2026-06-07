/**
 * Pomodoro — alertas sonoros e visuais para a tela de Sessão.
 *
 * Tudo é client-side e sem dependências/assets: o som é gerado via Web Audio
 * (um pequeno "chime"), o aviso visual usa a Notification API (aparece mesmo
 * com a aba em background) + piscar do título da aba como fallback.
 *
 * O AudioContext precisa ser criado a partir de um gesto do usuário (clicar em
 * "Iniciar"); por isso expomos `primeAudio()` para ser chamado nesse momento.
 */

export const POMODORO_PRESETS = [
  { id: 'off', label: 'Sem pomodoro', work: 0, brk: 0 },
  { id: '25/5', label: '25 / 5', work: 25, brk: 5 },
  { id: '50/10', label: '50 / 10', work: 50, brk: 10 }
]

export const DEFAULT_POMODORO = { id: 'off', work: 0, brk: 0 }

/* ---------------- Áudio (Web Audio, sem assets) ---------------- */
let audioCtx = null
function getCtx() {
  if (typeof window === 'undefined') return null
  const AC = window.AudioContext || window.webkitAudioContext
  if (!AC) return null
  if (!audioCtx) audioCtx = new AC()
  return audioCtx
}

/** Liga o áudio dentro de um gesto do usuário (chamar no clique de "Iniciar"). */
export function primeAudio() {
  const ctx = getCtx()
  if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {})
}

/** Toca um pequeno chime de `notes` bipes ascendentes. */
export function playChime(steps = 2) {
  const ctx = getCtx()
  if (!ctx) return
  if (ctx.state === 'suspended') ctx.resume().catch(() => {})
  const now = ctx.currentTime
  const base = 660
  for (let i = 0; i < steps; i++) {
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    const t = now + i * 0.18
    osc.type = 'sine'
    osc.frequency.setValueAtTime(base * (1 + i * 0.26), t)
    gain.gain.setValueAtTime(0.0001, t)
    gain.gain.exponentialRampToValueAtTime(0.25, t + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.16)
    osc.connect(gain).connect(ctx.destination)
    osc.start(t)
    osc.stop(t + 0.18)
  }
}

/* ---------------- Notificação visual (aba em background) ---------------- */
/** Pede permissão de notificação (idempotente). Retorna true se concedida. */
export async function ensureNotifyPermission() {
  if (typeof Notification === 'undefined') return false
  if (Notification.permission === 'granted') return true
  if (Notification.permission === 'denied') return false
  try { return (await Notification.requestPermission()) === 'granted' } catch { return false }
}

/** Mostra uma notificação do sistema (visível com a aba em background). */
export function showNotification(title, body) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
  try { new Notification(title, { body, tag: 'atlas-pomodoro', renotify: true }) } catch {}
}

/* ---------------- Piscar título da aba (fallback visual) ---------------- */
let flashTimer = null
let originalTitle = null
/** Pisca o título da aba com `msg` até o usuário voltar o foco para a página. */
export function flashTitle(msg) {
  if (typeof document === 'undefined') return
  stopFlash()
  originalTitle = document.title
  let on = false
  flashTimer = setInterval(() => {
    document.title = on ? originalTitle : msg
    on = !on
  }, 1000)
  const restore = () => { if (document.visibilityState === 'visible') stopFlash() }
  document.addEventListener('visibilitychange', restore, { once: true })
}
export function stopFlash() {
  if (flashTimer) { clearInterval(flashTimer); flashTimer = null }
  if (originalTitle != null) { document.title = originalTitle; originalTitle = null }
}

/** Dispara o alerta completo (som + notificação + piscar título). */
export function fireAlert(title, body, steps = 3) {
  playChime(steps)
  showNotification(title, body)
  if (document.visibilityState !== 'visible') flashTitle(`🔔 ${title}`)
}
