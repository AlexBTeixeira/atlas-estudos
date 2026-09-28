import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db.js'
import { pullFromServer, pushAllToServer, findOrphans } from '../db/repo.js'
import { getAppToken, setAppToken, outboxSnapshot, discardOutbox, discardStuckOutbox } from '../api/client.js'
import { useApp } from '../state/store.jsx'
import { MetaLabel, PressableScale, inputStyle } from '../components/primitives.jsx'

/**
 * Configurações do Atlas — o que vale para a CASA, não para um cômodo.
 *
 * O critério para uma opção morar aqui é uma pergunta só: mudá-la em Estudos e
 * não mudar em Lugares faria sentido? Tema, formato da navegação, fila de
 * sincronização e token de acesso ao Worker respondem "não" — são um só
 * aparelho, um só banco, um só servidor. Provedor de IA, meta de revisão,
 * importação de planilha e as conquistas de cada app respondem "sim", e por
 * isso continuam onde estavam.
 *
 * Fica sobreposto ao app aberto (e não numa aba própria) porque configuração é
 * desvio, não destino: sai-se dela para o mesmo lugar de onde se entrou. Por
 * isso também é alcançável dos dois apps e do hub, sempre pelo mesmo gesto —
 * o seletor de app.
 */
export default function GeneralSettings({ onClose }) {
  const { theme, changeTheme, headerNav, setHeaderNav, notify, syncNow, syncing } = useApp()
  const [token, setToken] = useState('')
  const [online, setOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true)
  const [resyncing, setResyncing] = useState(false)
  const [orphans, setOrphans] = useState(null)
  const pending = useLiveQuery(() => db.outbox.count(), [], 0)
  const queue = useLiveQuery(() => outboxSnapshot(60), [], [])
  const stuck = (queue || []).filter((i) => i.blocked)

  useEffect(() => { setToken(getAppToken()) }, [])
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])

  // Esc fecha: é uma camada sobreposta, e toda camada sobreposta do Atlas fecha assim.
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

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
      // O resumo diz o que SUBIU, não o que foi enfileirado: "reenviado: 120 notas"
      // com 6 registros recusados era exatamente o relato que não batia com a tela.
      notify(
        n.offline
          ? 'Servidor inalcançável — nada subiu. Os dados continuam salvos aqui.'
          : n.stuck
            ? `${n.sent} registros enviados · ${n.stuck} recusados pelo servidor (veja a lista abaixo).`
            : `Tudo enviado: ${n.courses} cursos, ${n.notes} notas, ${n.goals} metas, ${n.sessions} sessões.`
      )
    } catch (e) {
      notify('Falha ao reenviar: ' + (e?.message || e))
    } finally { setResyncing(false) }
  }

  /** Descarta UMA pendência travada (o dado local não é tocado). */
  async function dropOne(seq) {
    await discardOutbox(seq)
    notify('Pendência descartada. O registro continua salvo neste aparelho.')
  }

  async function dropStuck() {
    if (!window.confirm(
      `Descartar ${stuck.length} ${stuck.length === 1 ? 'pendência travada' : 'pendências travadas'}?\n\n` +
      'Isto NÃO apaga nada deste aparelho — só para de tentar reenviar esses registros. ' +
      'Eles voltam para a fila se você usar "Reenviar tudo ao servidor" depois.'
    )) return
    const n = await discardStuckOutbox()
    notify(`${n} ${n === 1 ? 'pendência descartada' : 'pendências descartadas'}.`)
  }

  /** Procura registros locais órfãos (pai inexistente) — a causa clássica de FK travada. */
  async function checkOrphans() {
    const list = await findOrphans()
    setOrphans(list)
    notify(list.length
      ? `${list.length} ${list.length === 1 ? 'registro órfão' : 'registros órfãos'} encontrados.`
      : 'Nenhum registro órfão: todo dado local tem seu curso/nota de origem.')
  }

  return (
    <div className="settings-layer">
      <header className="settings-layer-head">
        <PressableScale onClick={onClose} aria-label="Fechar" className="settings-layer-back">‹</PressableScale>
        <div style={{ flex: 1, minWidth: 0 }}>
          <MetaLabel>Atlas · vale para os dois apps</MetaLabel>
          <h1 className="t-sectionTitle" style={{ margin: '2px 0 0' }}>Configurações<span className="brand-text">.</span></h1>
        </div>
      </header>

      <div className="scroll-area" style={{ paddingBottom: 'calc(var(--space-xxl) + env(safe-area-inset-bottom))' }}>
        <div className="settings-layer-inner col-flow">
          {/* Tema */}
          <section className="section">
            <MetaLabel style={{ display: 'block', marginBottom: 'var(--space-xs)' }}>Tema</MetaLabel>
            <div style={{ display: 'flex', gap: 'var(--space-xs)' }}>
              {[['auto', 'Auto'], ['light', 'Claro'], ['dark', 'Escuro']].map(([k, label]) => (
                <PressableScale key={k} onClick={() => changeTheme(k)} className="chip" data-active={theme === k} style={{ flex: 1, justifyContent: 'center' }}>{label}</PressableScale>
              ))}
            </div>
          </section>

          {/* Navegação do desktop: trilha lateral ou header no topo (toggle) */}
          <section className="section">
            <MetaLabel style={{ display: 'block', marginBottom: 'var(--space-xs)' }}>Navegação (desktop)</MetaLabel>
            <div className="card card-pad" style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-md)' }}>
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
          </section>

          {/* Sincronização — a fila é UMA só para os dois apps */}
          <section className="section">
            <MetaLabel style={{ display: 'block', marginBottom: 'var(--space-xs)' }}>Sincronização</MetaLabel>
            <div className="stack">
              <div className="card card-pad" style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-md)' }}>
                <span style={{ width: 10, height: 10, borderRadius: 999, flexShrink: 0, background: online ? 'var(--brand-fallback)' : 'var(--text-tertiary)' }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="t-bodyEmphasis">{online ? 'Online' : 'Offline'}</div>
                  <MetaLabel>
                    {pending > 0
                      ? `${pending} ${pending === 1 ? 'ALTERAÇÃO PENDENTE' : 'ALTERAÇÕES PENDENTES'}${stuck.length ? ` · ${stuck.length} TRAVADAS` : ''}`
                      : 'TUDO SINCRONIZADO'}
                  </MetaLabel>
                </div>
                <PressableScale onClick={syncNow} className="chip" disabled={syncing || !online} style={{ flexShrink: 0, opacity: syncing || !online ? 0.6 : 1 }}>
                  {syncing ? 'Sincronizando…' : 'Sincronizar'}
                </PressableScale>
              </div>
              <p className="t-body tsec section-note" style={{ marginBottom: 0 }}>
                Atalho: <strong>duplo clique no logo “Atlas.”</strong> sincroniza de qualquer tela. Estudos e Lugares
                dividem esta fila — o que estiver pendente de qualquer um dos dois sobe junto.
              </p>

              {/* Fila travada — o motivo da recusa, item a item. Sem isto, o contador de
                  pendências fica num número que nenhum botão resolve e ninguém sabe por quê. */}
              {stuck.length > 0 && (
                <div className="card card-pad">
                  <div className="t-bodyEmphasis">O servidor recusou estes registros</div>
                  <p className="t-body tsec section-note" style={{ marginTop: 4 }}>
                    Eles continuam salvos neste aparelho — só não sobem. O motivo mais comum é
                    dependência ausente no servidor (o curso da nota) ou uma migração do banco
                    que ainda não foi aplicada no D1 remoto.
                  </p>
                  {stuck.map((i) => (
                    <div key={i.seq} className="sync-row">
                      <span className="badge">{i.label}</span>
                      <div style={{ minWidth: 0 }}>
                        <div className="t-label clamp-2">{i.deleted ? `Exclusão · ${i.title}` : i.title || '—'}</div>
                        <MetaLabel>{i.status ? `HTTP ${i.status}` : 'ERRO'} · {i.attempts} TENTATIVAS</MetaLabel>
                        <p className="t-body tsec clamp-3" style={{ margin: '4px 0 0' }}>{i.error || 'Sem detalhe do servidor.'}</p>
                      </div>
                      <PressableScale onClick={() => dropOne(i.seq)} className="chip">Descartar</PressableScale>
                    </div>
                  ))}
                  <PressableScale onClick={dropStuck} className="btn btn-ghost btn-block" style={{ marginTop: 'var(--space-sm)' }}>
                    Descartar as {stuck.length} travadas
                  </PressableScale>
                </div>
              )}

              <div className="card card-pad">
                <p className="t-body tsec section-note">
                  Reenvia todos os dados locais ao servidor, na ordem certa (cursos primeiro). Use se o servidor foi resetado ou se notas estão presas sem sincronizar.
                </p>
                <PressableScale onClick={resyncAll} className="btn btn-ghost btn-block" disabled={resyncing || !online} style={{ opacity: resyncing || !online ? 0.6 : 1 }}>
                  {resyncing ? 'Reenviando…' : 'Reenviar tudo ao servidor'}
                </PressableScale>
                <PressableScale onClick={checkOrphans} className="btn btn-ghost btn-block" style={{ marginTop: 'var(--space-xs)' }}>
                  Procurar registros órfãos
                </PressableScale>
                {orphans && (
                  <div style={{ marginTop: 'var(--space-sm)' }}>
                    {orphans.length === 0 ? (
                      <MetaLabel>NENHUM ÓRFÃO · TODO REGISTRO TEM SEU PAI</MetaLabel>
                    ) : (
                      <>
                        <p className="t-body tsec" style={{ margin: '0 0 var(--space-xs)' }}>
                          Estes apontam para um curso/nota que não existe mais aqui. O banco do servidor
                          tem chave estrangeira, então eles serão recusados para sempre: reabra o registro
                          e escolha um curso, ou descarte a pendência acima.
                        </p>
                        {orphans.slice(0, 20).map((o) => (
                          <div key={o.id} className="rev-item-row" style={{ alignItems: 'center' }}>
                            <span className="badge" style={{ flexShrink: 0 }}>{o.kind}</span>
                            <span className="t-label clamp-2" style={{ flex: 1, minWidth: 0 }}>{o.title || o.id}</span>
                            <MetaLabel style={{ flexShrink: 0 }}>SEM {o.missing}</MetaLabel>
                          </div>
                        ))}
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* Acesso ao servidor (token do app — NÃO é chave de terceiros) */}
          <section className="section">
            <MetaLabel style={{ display: 'block', marginBottom: 'var(--space-xs)' }}>Acesso ao servidor</MetaLabel>
            <div className="card card-pad">
              <p className="t-body tsec section-note" style={{ marginBottom: 'var(--space-sm)' }}>
                Token de acesso ao seu Worker (se você o protegeu com <code>APP_ACCESS_TOKEN</code>). Fica só neste
                dispositivo e vale para os dois apps — é o mesmo servidor.
              </p>
              <input
                type="password" value={token} onChange={(e) => setToken(e.target.value)}
                placeholder="cole o token de acesso" autoComplete="off"
                style={{ ...inputStyle, fontFamily: 'var(--font-mono)', fontSize: 13 }}
              />
              <button className="btn btn-ghost btn-block" onClick={saveToken} style={{ marginTop: 'var(--space-sm)' }}>Salvar token</button>
            </div>
          </section>

          {/* Nota de segurança (sem campos de chave de API — §2) */}
          <section className="section">
            <MetaLabel style={{ display: 'block', marginBottom: 'var(--space-xs)' }}>Segurança</MetaLabel>
            <div className="card card-pad">
              <p className="t-body tsec section-note" style={{ marginBottom: 0 }}>
                As chaves do Gemini, do Claude (Anthropic), do Notion e do Google Maps ficam no servidor
                (Worker Secrets) e nunca trafegam para este app.
              </p>
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}
