import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, getSetting, setSetting } from '../db/db.js'
import { updateCourse, wipeLocalData, backfillNoteTags, notesMissingTags } from '../db/repo.js'
import { api } from '../api/client.js'
import { ACHIEVEMENTS } from '../lib/gamification.js'
import { exportBackup, importBackup } from '../lib/backup.js'
import { useApp } from '../state/store.jsx'
import { Screen, ScrollArea, ScreenHeader, MetaLabel, PressableScale } from '../components/primitives.jsx'
import CategoryGlyph from '../components/CategoryGlyph.jsx'
import ReviewBackfill from '../components/ReviewBackfill.jsx'
import { getReviewGoal, setReviewGoal } from '../db/review-repo.js'
import { DEFAULT_GOAL_ITEMS } from '../lib/review.js'
import { localPortalConfig, savePortalConfig } from '../db/discipline-repo.js'
import { PROFILES } from '../lib/disciplines.js'

/**
 * "Mais" do Estudos — o que é DESTE app.
 *
 * Tema, formato da navegação, fila de sincronização e token do servidor saíram
 * daqui para as Configurações do Atlas: são um aparelho só, um banco só e um
 * servidor só, e mantê-los em Estudos fazia parecer que Lugares tinha (ou
 * precisaria ter) os seus. O que ficou não faz sentido nenhum fora daqui —
 * provedor de IA das notas, autosave da captura, destino no Notion, meta de
 * revisão, conquistas de estudo e o backup das tabelas do Estudos.
 */
export default function Settings() {
  const { notify, openSettings, setTab } = useApp()
  const [interval, setInterval] = useState(3000)
  const [aiProvider, setAiProvider] = useState('gemini')
  const [reviewGoal, setReviewGoalState] = useState(DEFAULT_GOAL_ITEMS)
  const [online, setOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true)
  const [tagJob, setTagJob] = useState(null) // { done, total, title } enquanto o backfill roda
  const stopTags = useRef(false)
  const unlocked = useLiveQuery(() => db.achievements.toArray(), [], [])
  // Notas sem tags: o contador do botão de backfill (reage a cada nota etiquetada).
  const untagged = useLiveQuery(() => notesMissingTags().then((l) => l.length), [], 0)
  const unlockedSet = new Set((unlocked || []).map((a) => a.id))

  useEffect(() => { getSetting('auto_save_interval', 3000).then((v) => setInterval(Number(v) || 3000)) }, [])
  useEffect(() => { getSetting('ai_provider', 'gemini').then((v) => setAiProvider(v === 'claude' ? 'claude' : 'gemini')) }, [])
  useEffect(() => { getReviewGoal().then(setReviewGoalState) }, [])
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])

  /**
   * Gera tags (IA) para as notas antigas que ainda não têm nenhuma.
   * Só escreve o campo `tags` — nenhuma nota é apagada nem reescrita.
   */
  async function runBackfill() {
    if (tagJob) return
    const pending = await notesMissingTags()
    if (!pending.length) { notify('Todas as notas já têm tags.'); return }
    if (!window.confirm(`Gerar tags por IA para ${pending.length} ${pending.length === 1 ? 'nota' : 'notas'} sem tags?\n\nSó o campo de tags é alterado — o texto das notas não é tocado.`)) return

    stopTags.current = false
    setTagJob({ done: 0, total: pending.length, title: null })
    try {
      const r = await backfillNoteTags({
        onProgress: setTagJob,
        shouldStop: () => stopTags.current
      })
      notify(
        r.stopped
          ? `Interrompido: ${r.tagged} nota(s) com tags novas.`
          : `Tags geradas em ${r.tagged} de ${r.total} nota(s).` + (r.failed ? ` ${r.failed} falharam.` : '')
      )
    } catch (e) {
      notify('Falha ao gerar tags: ' + (e?.message || e))
    } finally { setTagJob(null) }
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

  async function saveGoal(v) {
    setReviewGoalState(await setReviewGoal(v))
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
        {/* A porta para o que vale para os dois apps. Fica no topo porque é a
            primeira coisa que se procura aqui depois da mudança — e é um
            atalho, não uma seção: as opções em si moram na camada. */}
        <PressableScale onClick={openSettings} className="card card-pad settings-link">
          <span style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
            <span className="t-bodyEmphasis" style={{ display: 'block' }}>Configurações do Atlas</span>
            <MetaLabel>Tema · navegação · sincronização · acesso ao servidor</MetaLabel>
          </span>
          <span className="tter" style={{ fontSize: 18, flexShrink: 0 }}>›</span>
        </PressableScale>

        {/* Em telas largas as seções se repartem em duas colunas (.col-flow):
            são cartões independentes, e uma pilha única deixava metade do
            monitor vazia. */}
        <div className="col-flow">
        {/* Provedor de IA (enriquecimento, tags, título, resumo semanal) */}
        <section className="section">
        <MetaLabel style={{ display: 'block', marginBottom: 'var(--space-xs)' }}>Provedor de IA</MetaLabel>
        <div style={{ display: 'flex', gap: 'var(--space-xs)', marginBottom: 'var(--space-xs)' }}>
          {[['gemini', 'Gemini'], ['claude', 'Claude · Haiku 4.5']].map(([k, label]) => (
            <PressableScale key={k} onClick={() => changeProvider(k)} className="chip" data-active={aiProvider === k} style={{ flex: 1, justifyContent: 'center' }}>{label}</PressableScale>
          ))}
        </div>
        <p className="t-body tsec section-note">
          Escolhe qual modelo enriquece as notas. Cada provedor usa sua própria chave no servidor (Worker Secret); o app só envia a sua escolha, nunca a chave.
        </p>
        </section>

        {/* Autosave */}
        <section className="section">
        <MetaLabel style={{ display: 'block', marginBottom: 'var(--space-xs)' }}>Autosave da captura</MetaLabel>
        <div className="card card-pad" style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-md)' }}>
          <input
            type="range" min={1000} max={10000} step={500} value={interval}
            onChange={(e) => saveInterval(e.target.value)}
            style={{ flex: 1, accentColor: 'var(--brand-fallback)' }}
          />
          <span className="t-meta" style={{ color: 'var(--text-secondary)', minWidth: 56, textAlign: 'right' }}>{(interval / 1000).toFixed(1)}s</span>
        </div>
        </section>

        {/* Destino Notion por curso */}
        <section className="section">
        <MetaLabel style={{ display: 'block', marginBottom: 'var(--space-xs)' }}>Destino padrão do Notion (por curso)</MetaLabel>
        <CoursesNotionDest />
        </section>

        {/* Conquistas */}
        <section className="section">
        <MetaLabel style={{ display: 'block', marginBottom: 'var(--space-xs)' }}>Conquistas</MetaLabel>
        <div className="grid-cards">
          {Object.entries(ACHIEVEMENTS).map(([slug, a]) => {
            const got = unlockedSet.has(slug)
            return (
              <div key={slug} className="card card-pad" style={{ display: 'flex', gap: 'var(--space-sm)', alignItems: 'center', opacity: got ? 1 : 0.55 }}>
                <CategoryGlyph shape={a.glyph} size={22} active={got} />
                <div style={{ minWidth: 0 }}>
                  <div className="t-bodyEmphasis" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{a.title}</div>
                  <MetaLabel>{got ? 'DESBLOQUEADA' : 'BLOQUEADA'}</MetaLabel>
                </div>
              </div>
            )
          })}
        </div>
        </section>

        {/* Portal das faculdades: liga cada perfil (FIA/PUCRS) a um curso existente.
            Fica em Estudos (não nas Configurações do Atlas) porque disciplinas e
            progresso das faculdades são conteúdo DESTE app. */}
        <section className="section">
        <MetaLabel style={{ display: 'block', marginBottom: 'var(--space-xs)' }}>Portal (progresso das faculdades)</MetaLabel>
        <div className="card card-pad">
          <p className="t-body tsec section-note">
            Escolha qual curso corresponde a cada faculdade. É o que liga as disciplinas e o
            progresso lido do portal (pelo <code>fia_cli.py agente</code>) ao curso certo.
            Nenhum curso é criado automaticamente.
          </p>
          <PortalConfig notify={notify} />
          <PressableScale onClick={() => setTab('agent')} className="btn btn-ghost btn-block" style={{ marginTop: 'var(--space-md)' }}>
            Agente · fila, agendamentos e registro de tempo espaçado
          </PressableScale>
        </div>
        </section>

        {/* Meta DIÁRIA de revisão — separada das metas semanais por curso */}
        <section className="section">
        <MetaLabel style={{ display: 'block', marginBottom: 'var(--space-xs)' }}>Meta diária de revisão</MetaLabel>
        <div className="card card-pad">
          <p className="t-body tsec section-note">
            Quantos ITENS de repetição espaçada por dia — é este número que define o tamanho da
            fila (o resto do acervo espera a vez, sorteado, nos próximos dias). O tempo continua
            sendo medido: ao fim de cada rodada ele vira sessão de estudo, com XP e streak. A meta
            é separada das metas semanais dos cursos: estudar conteúdo novo e revisar o antigo são
            hábitos diferentes e competem entre si — juntar os dois num contador só esconde quando
            a revisão parou.
          </p>
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-md)' }}>
            <input
              type="range" min={5} max={200} step={5} value={reviewGoal}
              onChange={(e) => saveGoal(e.target.value)}
              style={{ flex: 1, accentColor: 'var(--brand-fallback)' }}
            />
            <span className="t-meta" style={{ color: 'var(--text-secondary)', minWidth: 78, textAlign: 'right' }}>{reviewGoal} ITENS</span>
          </div>
        </div>
        </section>

        {/* Geração do material de revisão a partir das notas existentes */}
        <section className="section">
        <MetaLabel style={{ display: 'block', marginBottom: 'var(--space-xs)' }}>Questões e flashcards</MetaLabel>
        <ReviewBackfill />
        </section>

        {/* Tags por IA — curadoria das notas (alimenta a busca e o Grafo) */}
        <section className="section">
        <MetaLabel style={{ display: 'block', marginBottom: 'var(--space-xs)' }}>Tags das notas</MetaLabel>
        <div className="card card-pad">
          <p className="t-body tsec section-note">
            Notas enriquecidas já ganham tags automaticamente. Use isto para etiquetar as notas
            antigas: a IA lê o texto e grava só o campo de tags — nenhuma nota é alterada ou apagada.
            As tags alimentam a busca e as conexões do Grafo.
          </p>

          {tagJob ? (
            <>
              <div className="tagjob-bar"><span style={{ width: `${Math.round((tagJob.done / Math.max(1, tagJob.total)) * 100)}%` }} /></div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--space-sm)', margin: '8px 0 var(--space-sm)' }}>
                <MetaLabel>{tagJob.done} / {tagJob.total}</MetaLabel>
                <span className="t-label tsec clamp-1" style={{ flex: 1, minWidth: 0, textAlign: 'right' }}>{tagJob.title || ''}</span>
              </div>
              <PressableScale onClick={() => { stopTags.current = true }} className="btn btn-ghost btn-block" style={{ color: 'var(--text-secondary)' }}>
                Interromper
              </PressableScale>
            </>
          ) : (
            <PressableScale
              onClick={runBackfill}
              className="btn btn-ghost btn-block"
              disabled={!online || untagged === 0}
              style={{ opacity: !online || untagged === 0 ? 0.6 : 1 }}
            >
              {untagged === 0 ? 'Todas as notas já têm tags' : `Gerar tags para ${untagged} nota${untagged === 1 ? '' : 's'}`}
            </PressableScale>
          )}
        </div>
        </section>

        {/* Backup local */}
        <section className="section">
        <MetaLabel style={{ display: 'block', marginBottom: 'var(--space-xs)' }}>Backup dos dados</MetaLabel>
        <div className="card card-pad">
          <p className="t-body tsec section-note">Exporte tudo (cursos, metas, sessões, notas) para um arquivo, ou restaure de um backup.</p>
          <div style={{ display: 'flex', gap: 'var(--space-sm)' }}>
            <PressableScale onClick={exportBackup} className="btn btn-ghost" style={{ flex: 1 }}>Exportar</PressableScale>
            <label className="btn btn-ghost" style={{ flex: 1, cursor: 'pointer' }}>
              Importar
              <input type="file" accept="application/json" onChange={doImport} style={{ display: 'none' }} />
            </label>
          </div>
        </div>
        </section>

        {/* Zona de perigo */}
        <section className="section">
        <MetaLabel style={{ display: 'block', marginBottom: 'var(--space-xs)' }}>Zona de perigo</MetaLabel>
        <div className="card card-pad">
          <p className="t-body tsec section-note">
            Apaga todos os dados deste dispositivo. Faça um backup antes, se quiser guardar. O servidor não é afetado.
          </p>
          <PressableScale onClick={wipeLocal} className="btn btn-ghost btn-block" style={{ color: 'var(--text-secondary)' }}>
            Apagar todos os dados locais
          </PressableScale>
        </div>
        </section>
        </div>
      </ScrollArea>
    </Screen>
  )
}

/** Liga cada perfil do portal (FIA, PUCRS) a um curso existente. */
function PortalConfig({ notify }) {
  const courses = useLiveQuery(() => db.courses.filter((c) => !c.archived).toArray(), [], [])
  const [cfg, setCfg] = useState(null)
  const [saving, setSaving] = useState('')

  useEffect(() => {
    localPortalConfig().then(setCfg)
    api.portal.getConfig().then((c) => { setCfg(c); setSetting('portal_config', c) }).catch(() => {})
  }, [])

  async function pick(profile, courseId) {
    setSaving(profile)
    try {
      const next = await savePortalConfig({ [profile]: courseId })
      setCfg(next)
    } catch (e) {
      notify?.(e?.detail || e?.message || 'Não foi possível salvar. Rode a migração 0006 no servidor.')
    } finally { setSaving('') }
  }

  if (!courses?.length) return <p className="t-body tsec" style={{ marginTop: 8 }}>Crie os cursos (FIA e PUCRS) primeiro.</p>
  const current = cfg || { fia: null, pucrs: null }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-md)', marginTop: 'var(--space-sm)' }}>
      {PROFILES.map((p) => (
        <div key={p.value}>
          <span className="t-label tsec" style={{ display: 'block', marginBottom: 6 }}>
            {p.label}{saving === p.value ? ' · salvando…' : ''}
          </span>
          <div style={{ display: 'flex', gap: 'var(--space-xs)', flexWrap: 'wrap' }}>
            <PressableScale onClick={() => pick(p.value, null)} className="chip" data-active={!current[p.value]}>Nenhum</PressableScale>
            {courses.map((c) => (
              <PressableScale
                key={c.id}
                onClick={() => pick(p.value, c.id)}
                className="chip chip-wrap" data-active={current[p.value] === c.id}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                <CategoryGlyph shape={c.shape} size={15} active={current[p.value] === c.id} />
                {c.name}
              </PressableScale>
            ))}
          </div>
        </div>
      ))}
    </div>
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
