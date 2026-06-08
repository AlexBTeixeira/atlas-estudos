import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, getSetting, setSetting } from '../db/db.js'
import { updateCourse, pullFromServer, pushAllToServer, wipeLocalData } from '../db/repo.js'
import { getAppToken, setAppToken } from '../api/client.js'
import { ACHIEVEMENTS } from '../lib/gamification.js'
import { exportBackup, importBackup } from '../lib/backup.js'
import { useApp } from '../state/store.jsx'
import { Screen, ScrollArea, ScreenHeader, MetaLabel, PressableScale, inputStyle } from '../components/primitives.jsx'
import CategoryGlyph from '../components/CategoryGlyph.jsx'

export default function Settings() {
  const { theme, changeTheme, headerNav, setHeaderNav, notify } = useApp()
  const [interval, setInterval] = useState(3000)
  const [aiProvider, setAiProvider] = useState('gemini')
  const [token, setToken] = useState('')
  const [online, setOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true)
  const [resyncing, setResyncing] = useState(false)
  const unlocked = useLiveQuery(() => db.achievements.toArray(), [], [])
  const pending = useLiveQuery(() => db.outbox.count(), [], 0)
  const unlockedSet = new Set((unlocked || []).map((a) => a.id))

  useEffect(() => { getSetting('auto_save_interval', 3000).then((v) => setInterval(Number(v) || 3000)) }, [])
  useEffect(() => { getSetting('ai_provider', 'gemini').then((v) => setAiProvider(v === 'claude' ? 'claude' : 'gemini')) }, [])
  useEffect(() => { setToken(getAppToken()) }, [])
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])

  function saveToken() {
    setAppToken(token.trim())
    notify(token.trim() ? 'Token salvo.' : 'Token removido.')
    pullFromServer() // valida o token e limpa o banner de 401 na hora
  }

  async function resyncAll() {
    if (resyncing) return
    setResyncing(true)
    try {
      const n = await pushAllToServer()
      notify(`Reenviado: ${n.courses} cursos, ${n.notes} notas, ${n.goals} metas, ${n.sessions} sessões.`)
    } catch (e) {
      notify('Falha ao reenviar: ' + (e?.message || e))
    } finally { setResyncing(false) }
  }

  async function wipeLocal() {
    if (!window.confirm('Apagar TODOS os dados deste dispositivo (cursos, metas, sessões, notas)?\n\nIsto não pode ser desfeito. O servidor não é afetado — para zerar o servidor use "npm run db:reset:remote".')) return
    await wipeLocalData()
    location.reload()
  }

  async function doImport(e) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const n = await importBackup(file)
      notify(`Backup importado (${n} registros).`)
    } catch (err) {
      notify('Falha ao importar: ' + err.message)
    }
  }

  async function saveInterval(v) {
    const n = Math.max(1000, Number(v) || 3000)
    setInterval(n)
    await setSetting('auto_save_interval', n)
  }

  async function changeProvider(p) {
    setAiProvider(p)
    await setSetting('ai_provider', p)
    notify(p === 'claude' ? 'IA: Claude (Haiku 4.5).' : 'IA: Gemini.')
  }

  return (
    <Screen>
      <ScreenHeader kicker="Ajustes" title="Mais" />
      <ScrollArea>
        {/* Tema */}
        <MetaLabel>Tema</MetaLabel>
        <div style={{ display: 'flex', gap: 'var(--space-xs)', margin: '8px 0 var(--space-lg)' }}>
          {[['auto', 'Auto'], ['light', 'Claro'], ['dark', 'Escuro']].map(([k, label]) => (
            <PressableScale key={k} onClick={() => changeTheme(k)} className="chip" data-active={theme === k} style={{ flex: 1, justifyContent: 'center' }}>{label}</PressableScale>
          ))}
        </div>

        {/* Navegação do desktop: trilha lateral ou header no topo (toggle) */}
        <MetaLabel>Navegação (desktop)</MetaLabel>
        <div className="card" style={{ padding: 'var(--space-md)', margin: '8px 0 var(--space-lg)', display: 'flex', alignItems: 'center', gap: 'var(--space-md)' }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="t-bodyEmphasis">Menu no topo</div>
            <p className="t-body tsec" style={{ margin: '2px 0 0' }}>
              {headerNav ? 'Navegação em header no topo da tela.' : 'Navegação na trilha lateral (padrão). Ligue para mover o menu para o topo.'}
            </p>
          </div>
          <PressableScale
            onClick={() => setHeaderNav(!headerNav)}
            aria-pressed={headerNav}
            style={{
              width: 48, height: 28, borderRadius: 999, border: 'none', flexShrink: 0, padding: 3, cursor: 'pointer',
              background: headerNav ? 'var(--brand-gradient)' : 'var(--surface-muted)',
              display: 'flex', justifyContent: headerNav ? 'flex-end' : 'flex-start',
              transition: 'background var(--motion-base)'
            }}
          >
            <span style={{ width: 22, height: 22, borderRadius: 999, background: '#fff', boxShadow: 'var(--shadow-card)' }} />
          </PressableScale>
        </div>

        {/* Provedor de IA (enriquecimento, tags, título, resumo semanal) */}
        <MetaLabel>Provedor de IA</MetaLabel>
        <div style={{ display: 'flex', gap: 'var(--space-xs)', margin: '8px 0 8px' }}>
          {[['gemini', 'Gemini'], ['claude', 'Claude · Haiku 4.5']].map(([k, label]) => (
            <PressableScale key={k} onClick={() => changeProvider(k)} className="chip" data-active={aiProvider === k} style={{ flex: 1, justifyContent: 'center' }}>{label}</PressableScale>
          ))}
        </div>
        <p className="t-body tsec" style={{ margin: '0 0 var(--space-lg)' }}>
          Escolhe qual modelo enriquece as notas. Cada provedor usa sua própria chave no servidor (Worker Secret); o app só envia a sua escolha, nunca a chave.
        </p>

        {/* Autosave */}
        <MetaLabel>Autosave da captura</MetaLabel>
        <div className="card" style={{ padding: 'var(--space-md)', margin: '8px 0 var(--space-lg)', display: 'flex', alignItems: 'center', gap: 'var(--space-md)' }}>
          <input
            type="range" min={1000} max={10000} step={500} value={interval}
            onChange={(e) => saveInterval(e.target.value)}
            style={{ flex: 1, accentColor: 'var(--brand-fallback)' }}
          />
          <span className="t-meta" style={{ color: 'var(--text-secondary)', minWidth: 56, textAlign: 'right' }}>{(interval / 1000).toFixed(1)}s</span>
        </div>

        {/* Destino Notion por curso */}
        <MetaLabel>Destino padrão do Notion (por curso)</MetaLabel>
        <CoursesNotionDest />

        {/* Conquistas */}
        <MetaLabel>Conquistas</MetaLabel>
        <div className="grid-cards" style={{ margin: '8px 0 var(--space-lg)' }}>
          {Object.entries(ACHIEVEMENTS).map(([slug, a]) => {
            const got = unlockedSet.has(slug)
            return (
              <div key={slug} className="card" style={{ padding: 'var(--space-md)', display: 'flex', gap: 'var(--space-sm)', alignItems: 'center', opacity: got ? 1 : 0.55 }}>
                <CategoryGlyph shape={a.glyph} size={22} active={got} />
                <div style={{ minWidth: 0 }}>
                  <div className="t-bodyEmphasis" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{a.title}</div>
                  <MetaLabel>{got ? 'DESBLOQUEADA' : 'BLOQUEADA'}</MetaLabel>
                </div>
              </div>
            )
          })}
        </div>

        {/* Sincronização */}
        <MetaLabel>Sincronização</MetaLabel>
        <div className="card" style={{ padding: 'var(--space-md)', margin: '8px 0 var(--space-lg)', display: 'flex', alignItems: 'center', gap: 'var(--space-md)' }}>
          <span style={{ width: 10, height: 10, borderRadius: 999, flexShrink: 0, background: online ? 'var(--brand-fallback)' : 'var(--text-tertiary)' }} />
          <div style={{ flex: 1 }}>
            <div className="t-bodyEmphasis">{online ? 'Online' : 'Offline'}</div>
            <MetaLabel>{pending > 0 ? `${pending} ALTERAÇÕES PENDENTES` : 'TUDO SINCRONIZADO'}</MetaLabel>
          </div>
        </div>
        <div className="card" style={{ padding: 'var(--space-md)', margin: '0 0 var(--space-lg)' }}>
          <p className="t-body tsec" style={{ margin: '0 0 var(--space-md)' }}>
            Reenvia todos os dados locais ao servidor, na ordem certa (cursos primeiro). Use se o servidor foi resetado ou se notas estão presas sem sincronizar.
          </p>
          <PressableScale onClick={resyncAll} className="btn btn-ghost btn-block" disabled={resyncing || !online} style={{ opacity: resyncing || !online ? 0.6 : 1 }}>
            {resyncing ? 'Reenviando…' : 'Reenviar tudo ao servidor'}
          </PressableScale>
        </div>

        {/* Backup local */}
        <MetaLabel>Backup dos dados</MetaLabel>
        <div className="card" style={{ padding: 'var(--space-md)', margin: '8px 0 var(--space-lg)' }}>
          <p className="t-body tsec" style={{ margin: '0 0 var(--space-md)' }}>Exporte tudo (cursos, metas, sessões, notas) para um arquivo, ou restaure de um backup.</p>
          <div style={{ display: 'flex', gap: 'var(--space-sm)' }}>
            <PressableScale onClick={exportBackup} className="btn btn-ghost" style={{ flex: 1 }}>Exportar</PressableScale>
            <label className="btn btn-ghost" style={{ flex: 1, cursor: 'pointer' }}>
              Importar
              <input type="file" accept="application/json" onChange={doImport} style={{ display: 'none' }} />
            </label>
          </div>
        </div>

        {/* Acesso ao servidor (token do app — NÃO é chave de terceiros) */}
        <MetaLabel>Acesso ao servidor</MetaLabel>
        <div className="card" style={{ padding: 'var(--space-md)', margin: '8px 0 var(--space-lg)' }}>
          <p className="t-body tsec" style={{ margin: '0 0 var(--space-sm)' }}>
            Token de acesso ao seu Worker (se você o protegeu com <code>APP_ACCESS_TOKEN</code>). Fica só neste dispositivo.
          </p>
          <input
            type="password" value={token} onChange={(e) => setToken(e.target.value)}
            placeholder="cole o token de acesso" autoComplete="off"
            style={{ ...inputStyle, fontFamily: 'var(--font-mono)', fontSize: 13 }}
          />
          <button className="btn btn-ghost btn-block" onClick={saveToken} style={{ marginTop: 'var(--space-sm)' }}>Salvar token</button>
        </div>

        {/* Nota de segurança (sem campos de chave de API — §2) */}
        <div className="card" style={{ padding: 'var(--space-md)', marginBottom: 'var(--space-lg)' }}>
          <MetaLabel>Segurança</MetaLabel>
          <p className="t-body tsec" style={{ margin: '8px 0 0' }}>
            As chaves do Gemini, do Claude (Anthropic) e do Notion ficam no servidor (Worker Secrets) e nunca trafegam para este app.
          </p>
        </div>

        {/* Zona de perigo */}
        <MetaLabel>Zona de perigo</MetaLabel>
        <div className="card" style={{ padding: 'var(--space-md)', margin: '8px 0 0' }}>
          <p className="t-body tsec" style={{ margin: '0 0 var(--space-md)' }}>
            Apaga todos os dados deste dispositivo. Faça um backup antes, se quiser guardar. O servidor não é afetado.
          </p>
          <PressableScale onClick={wipeLocal} className="btn btn-ghost btn-block" style={{ color: 'var(--text-secondary)' }}>
            Apagar todos os dados locais
          </PressableScale>
        </div>
      </ScrollArea>
    </Screen>
  )
}

function CoursesNotionDest() {
  const courses = useLiveQuery(() => db.courses.filter((c) => !c.archived).toArray(), [], [])
  if (!courses?.length) return <p className="t-body tsec" style={{ margin: '8px 0 var(--space-lg)' }}>Crie cursos para definir destinos.</p>
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-xs)', margin: '8px 0 var(--space-lg)' }}>
      {courses.map((c) => (
        <div key={c.id} className="card" style={{ padding: 'var(--space-sm) var(--space-md)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-sm)', marginBottom: 'var(--space-xs)' }}>
            <CategoryGlyph shape={c.shape} size={18} />
            <span className="t-bodyEmphasis" style={{ flex: 1, minWidth: 0, overflowWrap: 'break-word' }}>{c.name}</span>
          </div>
          <input
            defaultValue={c.notion_parent_id || ''}
            onBlur={(e) => updateCourse(c.id, { notion_parent_id: e.target.value.trim() || null })}
            placeholder="page/database id"
            style={{ width: '100%', fontSize: 12, fontFamily: 'var(--font-mono)', padding: '6px 8px', background: 'var(--surface-muted)', color: 'var(--text)', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)', outline: 'none' }}
          />
        </div>
      ))}
    </div>
  )
}
