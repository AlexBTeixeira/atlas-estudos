import { useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { db } from '../db/db.js'
import { saveNote, deleteNote, startSession } from '../db/repo.js'
import { api } from '../api/client.js'
import { unlockSlug } from '../lib/gamification.js'
import { toMarkers, fromMarkers, expandPlaceholders, handleImagePaste, placeholderIds } from '../lib/images.js'
import { noteConnections } from '../lib/graph.js'
import { generateReviewForNote, syncItemsCourse, deleteReviewItem, resetReviewItem } from '../db/review-repo.js'
import { linkNoteToDiscipline } from '../db/discipline-repo.js'
import { disciplineName, compareDisciplines } from '../lib/disciplines.js'
import { KIND_LABEL, parseOptions } from '../lib/review.js'
import { useApp } from '../state/store.jsx'
import { MetaLabel, PressableScale } from '../components/primitives.jsx'
import CategoryGlyph from '../components/CategoryGlyph.jsx'
import Overlay from '../components/Overlay.jsx'
import Sheet from '../components/Sheet.jsx'

export default function NoteDetail({ id, onClose }) {
  const { celebrate, goSession, openNote } = useApp()
  const note = useLiveQuery(() => db.notes.get(id), [id])
  const courses = useLiveQuery(() => db.courses.filter((c) => !c.archived).toArray(), [], [])
  const allNotes = useLiveQuery(() => db.notes.toArray(), [], [])
  const disciplines = useLiveQuery(() => (note?.course_id ? db.disciplines.where('course_id').equals(note.course_id).toArray() : Promise.resolve([])), [note?.course_id], [])
  const reviewItems = useLiveQuery(() => db.review_items.where('note_id').equals(id).toArray(), [id], [])
  const [tab, setTab] = useState('original') // 'original' | 'enriched'
  const [busy, setBusy] = useState(null) // 'ai' | 'export'
  const [error, setError] = useState('')
  const [exportOpen, setExportOpen] = useState(false)
  const [reviewMsg, setReviewMsg] = useState('')
  const [text, setText] = useState('')
  const [titleDraft, setTitleDraft] = useState('')
  const [enrichedView, setEnrichedView] = useState('') // enriquecido com imagens expandidas (base64) p/ a prévia
  const loadedFor = useRef(null)
  const saveTimer = useRef(null)
  const titleTimer = useRef(null)
  const editorRef = useRef(null)
  const caretRef = useRef(null)

  // Carrega o texto da nota uma vez por id (não sobrescreve enquanto digita).
  useEffect(() => {
    if (!note || loadedFor.current === note.id) return
    loadedFor.current = note.id
    setText(note.original_text || '')
    setTitleDraft(note.title && note.title !== 'Sem título' ? note.title : '')
  }, [note])

  // Expande os placeholders de imagem (→ base64) só para renderizar a prévia enriquecida.
  useEffect(() => {
    let alive = true
    if (note?.enriched_text) expandPlaceholders(note.enriched_text).then((t) => { if (alive) setEnrichedView(t) })
    else setEnrichedView('')
    return () => { alive = false }
  }, [note?.enriched_text])

  // Restaura o cursor após inserir uma imagem colada (o React reescreve o value).
  useEffect(() => {
    if (caretRef.current == null || !editorRef.current) return
    const pos = caretRef.current
    caretRef.current = null
    editorRef.current.focus()
    try { editorRef.current.setSelectionRange(pos, pos) } catch {}
  }, [text])

  // Conexões desta nota: os `[[links]]` que ela faz, quem aponta de volta para
  // ela, e notas que compartilham tags. É a mesma relação desenhada no Grafo.
  const conn = useMemo(() => noteConnections(note, allNotes || []), [note, allNotes])

  function onPaste(e) {
    handleImagePaste(e, {
      noteId: id,
      textarea: editorRef.current,
      value: text,
      onInsert: ({ next, caret }) => { caretRef.current = caret; onType(next) },
      onError: setError
    })
  }

  if (!note) return null
  const hasEnriched = !!note.enriched_text

  // Autosave local do texto original (cria título a partir da 1ª linha se ainda for "Sem título").
  function onType(value) {
    setText(value)
    clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => {
      const patch = { id, original_text: value, course_id: note.course_id }
      if (!note.title || note.title === 'Sem título') patch.title = firstLineTitle(value)
      saveNote(patch)
    }, 600)
  }

  // Título editável à mão (debounced). Vazio volta a "Sem título" — aí o autosave
  // do texto pode voltar a derivar o título da 1ª linha.
  function onTitleChange(value) {
    setTitleDraft(value)
    clearTimeout(titleTimer.current)
    titleTimer.current = setTimeout(() => {
      saveNote({ id, title: value.trim() || 'Sem título' })
    }, 600)
  }

  function removeNote() {
    if (!window.confirm('Excluir esta nota? Isto não pode ser desfeito.')) return
    clearTimeout(saveTimer.current)
    clearTimeout(titleTimer.current)
    deleteNote(id)
    onClose()
  }

  function linkCourse(course_id) {
    // Trocar de curso solta a disciplina (ela pertence a um curso).
    saveNote({ id, course_id, discipline_id: null })
    // As questões/flashcards herdam o curso da nota: sem isto, o filtro por curso
    // na Revisão ignoraria o material de uma nota revinculada depois.
    syncItemsCourse(id, course_id, null)
  }

  // Retoma o estudo a partir desta nota: abre uma sessão vinculada (continua a captura).
  async function resumeStudy() {
    if (!note.course_id) { setError('Vincule a nota a um curso para retomar o estudo.'); return }
    const existing = await db.study_sessions.where('status').anyOf('running', 'paused').count()
    if (existing === 0) await startSession(note.course_id, note.id)
    onClose()
    goSession()
  }

  async function enrich() {
    setError(''); setBusy('ai')
    let enriched = null
    try {
      // Troca as imagens por ___IMAGE_MARKER_N___ (a IA preserva); restaura depois.
      const { markered, map } = toMarkers(note.original_text)
      const { enriched_text, tags, title } = await api.enrich({ text: markered, course_id: note.course_id })
      const patch = { id, enriched_text: fromMarkers(enriched_text, map) }
      // Curadoria por IA. `generateTags` falha em silêncio no Worker (devolve []),
      // então tentamos de novo pelo endpoint dedicado — assim toda nota enriquecida
      // sai com tags, que é o que alimenta a busca e as conexões do Grafo.
      let finalTags = tags
      if (!finalTags?.length) {
        try { finalTags = (await api.tags(markered.slice(0, 6000)))?.tags } catch {}
      }
      if (finalTags?.length) patch.tags = JSON.stringify(finalTags)
      // Título da IA substitui o derivado das primeiras palavras (preserva um título digitado à mão).
      if (title) {
        const auto = firstLineTitle(note.original_text)
        if (!note.title || note.title === 'Sem título' || note.title === auto) patch.title = title
      }
      await saveNote(patch)
      celebrate(await unlockSlug('primeira_nota_enriquecida'))
      setTab('enriched')
      enriched = { ...note, ...patch }
    } catch (e) {
      setError('Não foi possível enriquecer agora. ' + e.message)
    } finally { setBusy(null) }

    // Enriqueceu → já vira material de revisão. Roda FORA do try acima (e não como
    // mais um campo do /ai/enrich) de propósito: o texto enriquecido aparece na hora
    // e a geração das questões acontece depois, sem segurar a leitura. A nota
    // recém-salva vai à mão porque o `useLiveQuery` ainda não reagiu à escrita.
    if (enriched) await genReview({ replace: true, silent: true, note: enriched })
  }

  /**
   * Gera (ou regera) as questões objetivas e os flashcards desta nota.
   * `silent` = disparado automaticamente após o enriquecimento: falha vira aviso
   * discreto na seção de Revisão, nunca um erro no meio da leitura da nota.
   */
  async function genReview({ replace = false, silent = false, note: source } = {}) {
    setBusy('review'); setReviewMsg('')
    try {
      const r = await generateReviewForNote(source || note, { replace })
      setReviewMsg(`${r.questions} questões e ${r.flashcards} flashcards prontos para revisar.`)
    } catch (e) {
      const msg = 'Não foi possível gerar a revisão. ' + (e?.message || e)
      if (silent) setReviewMsg(msg)
      else setError(msg)
    } finally { setBusy(null) }
  }

  async function copy() {
    const t = tab === 'enriched' && note.enriched_text ? note.enriched_text : text
    try { await navigator.clipboard.writeText(t) } catch {}
  }

  return (
    <Overlay
      onClose={onClose}
      title={note.title || 'Sem título'}
      kicker={note.notion_url ? 'NO NOTION' : hasEnriched ? 'ENRIQUECIDA' : 'RASCUNHO'}
    >
      {/* Título editável à mão */}
      <div style={{ marginBottom: 'var(--space-md)' }}>
        <MetaLabel>Título</MetaLabel>
        <input
          value={titleDraft}
          onChange={(e) => onTitleChange(e.target.value)}
          placeholder="Sem título"
          style={{
            width: '100%', marginTop: 6, display: 'block',
            background: 'transparent', color: 'var(--text)',
            border: 'none', borderBottom: '1px solid var(--border)', outline: 'none',
            fontFamily: 'var(--font-display)', fontSize: 18, padding: '4px 0'
          }}
        />
      </div>

      {/* Curso vinculado */}
      <div style={{ marginBottom: 'var(--space-md)' }}>
        <MetaLabel>Curso</MetaLabel>
        <div style={{ display: 'flex', gap: 'var(--space-xs)', flexWrap: 'wrap', marginTop: 6 }}>
          <PressableScale onClick={() => linkCourse(null)} className="chip" data-active={!note.course_id}>Nenhum</PressableScale>
          {(courses || []).map((c) => (
            <PressableScale key={c.id} onClick={() => linkCourse(c.id)} className="chip chip-wrap" data-active={note.course_id === c.id}>
              <CategoryGlyph shape={c.shape} size={16} active={note.course_id === c.id} /> {c.name}
            </PressableScale>
          ))}
        </div>
      </div>

      {/* Disciplina (quando o curso tem disciplinas) */}
      {note.course_id && (disciplines?.length ?? 0) > 0 && (
        <div style={{ marginBottom: 'var(--space-md)' }}>
          <MetaLabel>Disciplina</MetaLabel>
          <div style={{ display: 'flex', gap: 'var(--space-xs)', flexWrap: 'wrap', marginTop: 6 }}>
            <PressableScale onClick={() => linkNoteToDiscipline(id, null)} className="chip" data-active={!note.discipline_id}>Nenhuma</PressableScale>
            {disciplines.slice().sort(compareDisciplines).map((d) => (
              <PressableScale key={d.id} onClick={() => linkNoteToDiscipline(id, d.id)} className="chip chip-wrap" data-active={note.discipline_id === d.id}>
                {disciplineName(d)}
              </PressableScale>
            ))}
          </div>
        </div>
      )}

      {/* Tags (curadoria por IA) */}
      {parseTags(note.tags).length > 0 && (
        <div style={{ marginBottom: 'var(--space-md)' }}>
          <MetaLabel>Tags</MetaLabel>
          <div style={{ display: 'flex', gap: 'var(--space-xs)', flexWrap: 'wrap', marginTop: 6 }}>
            {parseTags(note.tags).map((t) => (
              <span key={t} className="chip" style={{ cursor: 'default', fontSize: 13, padding: '5px 11px' }}>{t}</span>
            ))}
          </div>
        </div>
      )}

      {/* Conexões (alimentam o Grafo) */}
      <Connections conn={conn} onOpen={openNote} />

      {/* Alternância original / enriquecida */}
      <div style={{ display: 'flex', gap: 'var(--space-xs)', marginBottom: 'var(--space-md)' }}>
        <PressableScale onClick={() => setTab('original')} className="chip" data-active={tab === 'original'}>Original</PressableScale>
        <PressableScale onClick={() => setTab('enriched')} className="chip" data-active={tab === 'enriched'} style={{ opacity: hasEnriched ? 1 : 0.5 }}>Enriquecida</PressableScale>
      </div>

      {error && <div className="card" style={{ padding: 'var(--space-md)', marginBottom: 'var(--space-md)', borderColor: 'var(--border-strong)' }}><MetaLabel color="var(--text-secondary)">{error}</MetaLabel></div>}

      {/* Corpo */}
      <div className="card" style={{ padding: 'var(--space-lg)', marginBottom: 'var(--space-lg)' }}>
        {tab === 'enriched' ? (
          hasEnriched ? (
            <div className="md-body">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{enrichedView || note.enriched_text}</ReactMarkdown>
            </div>
          ) : (
            <p className="t-body tsec" style={{ margin: 0 }}>Ainda não enriquecida. Use a IA para corrigir e estruturar.</p>
          )
        ) : (
          <>
            <textarea
              ref={editorRef}
              value={text}
              onChange={(e) => onType(e.target.value)}
              onPaste={onPaste}
              placeholder="Escreva o conteúdo da nota — salva sozinho, funciona offline. Cole imagens com Ctrl+V e cite outra nota com [[Título da nota]]."
              style={{
                width: '100%', minHeight: 260, resize: 'vertical', display: 'block',
                background: 'transparent', color: 'var(--text)', border: 'none', outline: 'none',
                fontFamily: 'var(--font-text)', fontSize: 15, lineHeight: '23px'
              }}
            />
            <ImageStrip text={text} />
          </>
        )}
      </div>

      {/* Revisão gerada a partir desta nota */}
      <ReviewSection
        items={reviewItems || []}
        busy={busy === 'review'}
        message={reviewMsg}
        onGenerate={() => genReview({ replace: (reviewItems || []).length > 0 })}
        canGenerate={(note.original_text || '').trim().length >= 120}
      />

      {/* Ações */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-sm)' }}>
        <PressableScale onClick={resumeStudy} className="btn btn-grad btn-block">
          Retomar estudo desta nota
        </PressableScale>
        <PressableScale onClick={enrich} className="btn btn-primary btn-block" style={{ opacity: busy ? 0.7 : 1 }} disabled={!!busy || !note.original_text}>
          {busy === 'ai' ? 'Enriquecendo…' : hasEnriched ? 'Reenriquecer com IA' : 'Enriquecer com IA'}
        </PressableScale>
        <PressableScale onClick={() => setExportOpen(true)} className="btn btn-ghost btn-block" disabled={!hasEnriched}>
          Exportar pro Notion
        </PressableScale>
        <PressableScale onClick={copy} className="btn btn-ghost btn-block">Copiar</PressableScale>
        <PressableScale onClick={removeNote} className="btn btn-ghost btn-block" style={{ marginTop: 'var(--space-md)', color: 'var(--text-secondary)' }}>
          Excluir nota
        </PressableScale>
      </div>

      <ExportSheet
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        note={note}
        celebrate={celebrate}
      />
    </Overlay>
  )
}

/* ---------------- Fluxo de exportação Notion ----------------
 * Navegação: intro → escolher página → escolher database → dentro do database
 * o usuário CRIA uma página nova ou faz APPEND numa página existente.
 * (Espelha a lógica original do notion_service.py: search-pages → list-databases →
 *  list-pages → create-page | append-to-page.)
 */
function ExportSheet({ open, onClose, note, celebrate }) {
  const [step, setStep] = useState('intro') // intro → pages → databases → dbpages
  const [pages, setPages] = useState(null)
  const [databases, setDatabases] = useState(null)
  const [dbPages, setDbPages] = useState(null)
  const [page, setPage] = useState(null)     // página-pai selecionada { id, title }
  const [database, setDatabase] = useState(null) // database selecionado { id, title }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState(null)

  function reset() {
    setStep('intro'); setPages(null); setDatabases(null); setDbPages(null)
    setPage(null); setDatabase(null); setError(''); setResult(null); setBusy(false)
  }
  function close() { reset(); onClose() }

  async function load(fn, set) {
    setBusy(true); setError('')
    try { const r = await fn(); set(r) } catch (e) { setError(e.message) } finally { setBusy(false) }
  }

  function start() {
    setStep('pages'); setResult(null); setError(''); setPages(null)
    load(() => api.notion.searchPages().then((r) => r.pages || []), setPages)
  }

  function openPage(p) {
    setPage(p); setDatabase(null); setDatabases(null); setStep('databases')
    load(() => api.notion.listDatabases(p.id).then((r) => r.databases || []), setDatabases)
  }

  function openDatabase(d) {
    setDatabase(d); setDbPages(null); setStep('dbpages')
    load(() => api.notion.listPages(d.id).then((r) => r.pages || []), setDbPages)
  }

  async function createIn(parentId, where) {
    setBusy(true); setError('')
    try {
      const content = await expandPlaceholders(note.enriched_text) // placeholders → base64 (Notion faz upload)
      const r = await api.notion.createPage(content, note.title || 'Sem título', parentId)
      await saveNote({ id: note.id, notion_page_id: r.page_id, notion_url: r.url })
      celebrate(await unlockSlug('primeira_exportacao_notion'))
      setResult(`Página criada${where ? ` em ${where}` : ''}. Meta cravada.`)
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }

  async function appendTo(pg) {
    setBusy(true); setError('')
    try {
      const content = await expandPlaceholders(note.enriched_text) // placeholders → base64 (Notion faz upload)
      const r = await api.notion.appendToPage(pg.id, content)
      await saveNote({ id: note.id, notion_page_id: pg.id, notion_url: pg.url || note.notion_url })
      celebrate(await unlockSlug('primeira_exportacao_notion'))
      setResult(`Conteúdo anexado a "${pg.title || 'página'}".`)
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }

  const titleByStep = {
    intro: 'Exportar pro Notion',
    pages: 'Escolha a página',
    databases: page?.title || 'Escolha o database',
    dbpages: database?.title || 'Página existente ou nova'
  }
  const back = {
    pages: () => setStep('intro'),
    databases: () => setStep('pages'),
    dbpages: () => setStep('databases')
  }[step]

  return (
    <Sheet open={open} onClose={close} title={
      <span style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-sm)' }}>
        {back && !result && (
          <PressableScale onClick={back} aria-label="Voltar" style={{ background: 'none', border: 'none', fontSize: 22, padding: 0, lineHeight: 1, color: 'var(--text)' }}>‹</PressableScale>
        )}
        {titleByStep[step]}
      </span>
    }>
      {error && (
        <div className="card" style={{ padding: 'var(--space-sm) var(--space-md)', marginBottom: 'var(--space-sm)', borderColor: 'var(--border-strong)' }}>
          <MetaLabel color="var(--text-secondary)">{error}</MetaLabel>
        </div>
      )}

      {result ? (
        <>
          <div className="card" style={{ padding: 'var(--space-md)', marginBottom: 'var(--space-md)', display: 'flex', alignItems: 'center', gap: 'var(--space-sm)' }}>
            <span className="brand-text t-sectionTitle" style={{ fontSize: 20 }}>✓</span>
            <span className="t-bodyEmphasis">{result}</span>
          </div>
          {note.notion_url && (
            <a className="btn btn-ghost btn-block" href={note.notion_url} target="_blank" rel="noreferrer" style={{ marginBottom: 'var(--space-xs)', textDecoration: 'none' }}>Abrir no Notion</a>
          )}
          <button className="btn btn-primary btn-block" onClick={close}>Concluir</button>
        </>
      ) : step === 'intro' ? (
        <>
          <p className="t-body tsec" style={{ marginTop: 0 }}>Escolha uma página, depois um database, e então crie uma página nova ou anexe a uma existente. As chaves do Notion ficam no servidor.</p>
          <button className="btn btn-primary btn-block" onClick={start} disabled={busy}>{busy ? 'Buscando…' : 'Buscar páginas'}</button>
        </>
      ) : step === 'pages' ? (
        <List
          items={pages} busy={busy}
          empty="Nenhuma página com databases encontrada. Compartilhe a página com a integração do Notion."
          onPick={openPage}
          glyph="›"
        />
      ) : step === 'databases' ? (
        <>
          <List
            items={databases} busy={busy}
            empty="Sem databases nesta página."
            onPick={openDatabase}
            glyph="›"
          />
          {databases && !busy && (
            <PressableScale onClick={() => createIn(page.id, page.title)} className="btn btn-ghost btn-block" style={{ marginTop: 'var(--space-sm)' }}>
              Criar página direto em "{page?.title}"
            </PressableScale>
          )}
        </>
      ) : (
        <>
          <PressableScale onClick={() => createIn(database.id, database.title)} className="btn btn-primary btn-block" style={{ marginBottom: 'var(--space-md)' }} disabled={busy}>
            ＋ Criar nova página neste database
          </PressableScale>
          <MetaLabel>Ou anexar a uma página existente</MetaLabel>
          <div style={{ height: 'var(--space-xs)' }} />
          <List
            items={dbPages} busy={busy}
            empty="Nenhuma página neste database ainda."
            onPick={appendTo}
            glyph="+ anexar"
          />
        </>
      )}
    </Sheet>
  )
}

function List({ items, onPick, empty, busy, glyph }) {
  if (busy && !items) return <p className="t-meta uppercase tsec" style={{ marginTop: 4 }}>Carregando…</p>
  if (!items) return null
  if (!items.length) return <p className="t-body tsec" style={{ marginTop: 4 }}>{empty}</p>
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-xs)', maxHeight: 340, overflowY: 'auto' }}>
      {items.map((it) => (
        <PressableScale as="div" key={it.id} onClick={() => onPick(it)} className="card interactive" style={{ padding: 'var(--space-md)', display: 'flex', alignItems: 'center', gap: 'var(--space-sm)' }}>
          <span className="t-bodyEmphasis" style={{ flex: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{it.title || 'Sem título'}</span>
          {glyph && <span className="tter t-meta uppercase" style={{ flexShrink: 0 }}>{glyph}</span>}
        </PressableScale>
      ))}
    </div>
  )
}

/**
 * Conexões da nota — o que dá sentido ao Grafo dentro do próprio detalhe:
 *  · "Cita": links `[[Título]]` escritos nesta nota e que resolvem para outra nota.
 *  · "Citada por": backlinks (quem escreveu `[[esta nota]]`).
 *  · "Relacionadas": notas que compartilham tags da curadoria por IA.
 */
function Connections({ conn, onOpen }) {
  const groups = [
    { key: 'out', label: 'Cita', items: conn.outgoing },
    { key: 'back', label: 'Citada por', items: conn.backlinks },
    { key: 'rel', label: 'Relacionadas por tags', items: conn.related.map((r) => r.note) }
  ].filter((g) => g.items.length > 0)

  if (!groups.length) return null

  return (
    <div style={{ marginBottom: 'var(--space-md)' }}>
      {groups.map((g) => (
        <div key={g.key} style={{ marginBottom: 'var(--space-sm)' }}>
          <MetaLabel>{g.label}</MetaLabel>
          <div className="conn-list">
            {g.items.slice(0, 6).map((n) => (
              <PressableScale as="div" key={n.id} onClick={() => onOpen(n.id)} className="conn-item">
                <span className="dot-kind" />
                <span className="t-label clamp-1" style={{ flex: 1, minWidth: 0 }}>{n.title || 'Sem título'}</span>
                <span className="tter" style={{ fontSize: 16, flexShrink: 0 }}>›</span>
              </PressableScale>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

/** Miniaturas das imagens coladas presentes no texto (confirma que o paste funcionou). */
function ImageStrip({ text }) {
  const ids = useMemo(() => [...new Set(placeholderIds(text))], [text])
  const key = ids.join(',')
  const imgs = useLiveQuery(() => (ids.length ? db.note_images.bulkGet(ids) : Promise.resolve([])), [key], [])
  const list = (imgs || []).filter(Boolean)
  if (!list.length) return null
  return (
    <div style={{ display: 'flex', gap: 'var(--space-xs)', flexWrap: 'wrap', marginTop: 'var(--space-md)', paddingTop: 'var(--space-md)', borderTop: '1px solid var(--border)' }}>
      {list.map((im) => (
        <img
          key={im.id} src={im.data} alt={im.alt || 'imagem'}
          style={{ width: 64, height: 64, objectFit: 'cover', borderRadius: 'var(--radius-md)', border: '1px solid var(--border)' }}
        />
      ))}
    </div>
  )
}

function firstLineTitle(text) {
  // Ignora linhas que são só imagem (placeholder ![...]({{...}})) ao derivar o título.
  const line = (text || '').split('\n').find((l) => l.trim() && !/^!\[.*\]\(.*\)\s*$/.test(l.trim()))
  return line ? line.trim().slice(0, 60) : 'Sem título'
}

/** Lê o campo tags (JSON string) de forma tolerante. */
function parseTags(raw) {
  try { const a = JSON.parse(raw || '[]'); return Array.isArray(a) ? a : [] } catch { return [] }
}


/**
 * Revisão desta nota — as questões objetivas e os flashcards que a IA extraiu.
 *
 * Fica no detalhe da nota (e não só na tela de Revisão) por dois motivos: é aqui
 * que dá para conferir se a IA entendeu o conteúdo, e é aqui que se apaga um item
 * ruim antes que ele volte para sempre na fila. Regerar substitui só os itens da
 * IA — e o agendamento dos recriados começa do zero, que é o certo: a nota mudou,
 * a memória sobre ela também.
 */
function ReviewSection({ items, busy, message, onGenerate, canGenerate }) {
  const [open, setOpen] = useState(false)
  const questions = items.filter((i) => i.kind === 'question')
  const flashcards = items.filter((i) => i.kind === 'flashcard')

  return (
    <section style={{ marginBottom: 'var(--space-lg)' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 'var(--space-sm)', marginBottom: 'var(--space-xs)' }}>
        <MetaLabel>Revisão</MetaLabel>
        {items.length > 0 && (
          <PressableScale onClick={() => setOpen((o) => !o)} className="chip" style={{ padding: '5px 11px', fontSize: 13 }}>
            {open ? 'Ocultar' : 'Ver itens'}
          </PressableScale>
        )}
      </div>

      <div className="card" style={{ padding: 'var(--space-md)' }}>
        {items.length > 0 ? (
          <p className="t-body" style={{ margin: '0 0 var(--space-sm)' }}>
            <strong>{questions.length}</strong> {questions.length === 1 ? 'questão' : 'questões'} e{' '}
            <strong>{flashcards.length}</strong> {flashcards.length === 1 ? 'flashcard' : 'flashcards'} desta nota.
          </p>
        ) : (
          <p className="t-body tsec" style={{ margin: '0 0 var(--space-sm)' }}>
            {canGenerate
              ? 'Ainda sem material de revisão. Enriquecer a nota já gera — ou gere agora.'
              : 'Escreva um pouco mais para a IA conseguir extrair questões e flashcards.'}
          </p>
        )}

        {message && <p className="t-meta uppercase tsec" style={{ margin: '0 0 var(--space-sm)' }}>{message}</p>}

        {open && items.length > 0 && (
          <div style={{ margin: '0 0 var(--space-sm)' }}>
            {items.map((it) => <ReviewItemRow key={it.id} item={it} />)}
          </div>
        )}

        <PressableScale onClick={onGenerate} className="btn btn-ghost btn-block" disabled={busy || !canGenerate}>
          {busy ? 'Gerando…' : items.length ? 'Regerar com IA' : 'Gerar questões e flashcards'}
        </PressableScale>
      </div>
    </section>
  )
}

/** Uma questão/flashcard no detalhe: revela a resposta e permite apagar ou reiniciar. */
function ReviewItemRow({ item }) {
  const [show, setShow] = useState(false)
  const options = parseOptions(item.options)

  return (
    <div className="rev-item-row" style={{ flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 'var(--space-xs)', width: '100%' }}>
        <span className="badge" style={{ marginTop: 2, flexShrink: 0 }}>{KIND_LABEL[item.kind]}</span>
        <PressableScale
          as="div"
          onClick={() => setShow((v) => !v)}
          className="t-label"
          style={{ flex: 1, minWidth: 0, background: 'none', border: 'none', textAlign: 'left', overflowWrap: 'anywhere' }}
        >
          {item.front}
        </PressableScale>
        <MetaLabel style={{ flexShrink: 0 }}>{item.state === 'new' ? 'NOVO' : item.interval_days + 'D'}</MetaLabel>
      </div>

      {show && (
        <div style={{ width: '100%', paddingTop: 6, borderTop: '1px solid var(--border)' }}>
          {options.length > 0 && (
            <ol style={{ margin: '0 0 6px', paddingLeft: '1.2em' }}>
              {options.map((o, i) => (
                <li
                  key={i}
                  className="t-body"
                  style={{ fontWeight: i === item.answer_index ? 700 : 400, color: i === item.answer_index ? 'var(--text)' : 'var(--text-secondary)' }}
                >
                  {o}
                </li>
              ))}
            </ol>
          )}
          {item.back && <p className="t-body tsec" style={{ margin: '0 0 6px' }}>{item.back}</p>}
          <div style={{ display: 'flex', gap: 'var(--space-xs)', flexWrap: 'wrap' }}>
            <PressableScale onClick={() => resetReviewItem(item.id)} className="chip" style={{ padding: '5px 11px', fontSize: 13 }}>Reiniciar</PressableScale>
            <PressableScale onClick={() => deleteReviewItem(item.id)} className="chip" style={{ padding: '5px 11px', fontSize: 13 }}>Excluir</PressableScale>
          </div>
        </div>
      )}
    </div>
  )
}
