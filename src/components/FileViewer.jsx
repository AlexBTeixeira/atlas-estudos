import { useEffect, useMemo, useState } from 'react'
import { fileUrl } from '../api/client.js'
import { parseVtt, clockLabel } from '../lib/disciplines.js'
import { PressableScale, MetaLabel } from './primitives.jsx'

/**
 * Visualizador de um arquivo do R2, em tela cheia.
 *  · PDF → <iframe> (visualizador nativo do navegador, com Range no Worker).
 *  · Legenda (.vtt) → transcrição com minutagem e busca na página.
 *  · Texto/markdown → texto puro.
 *  · Imagem → <img>.
 * O cookie `atlas_token` cobre o <iframe>/<img> sem cabeçalho Authorization.
 */
export default function FileViewer({ file, onClose }) {
  const url = fileUrl(file.id)
  const isPdf = /pdf/.test(file.mime)
  const isVtt = /vtt/.test(file.mime) || file.name.toLowerCase().endsWith('.vtt')
  const isText = /text|markdown/.test(file.mime) && !isVtt
  const isImage = /image/.test(file.mime)

  const [text, setText] = useState('')
  const [q, setQ] = useState('')

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  useEffect(() => {
    if (!isVtt && !isText) return
    let alive = true
    fetch(url, { headers: authHeader() }).then((r) => r.text()).then((t) => { if (alive) setText(t) }).catch(() => {})
    return () => { alive = false }
  }, [url, isVtt, isText])

  const cues = useMemo(() => (isVtt ? parseVtt(text) : []), [isVtt, text])
  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase()
    if (!needle) return cues
    return cues.filter((c) => c.text.toLowerCase().includes(needle))
  }, [cues, q])

  return (
    <div className="file-viewer">
      <header>
        <PressableScale onClick={onClose} aria-label="Fechar" style={{ background: 'none', border: 'none', fontSize: 22, padding: 4, color: 'var(--text)' }}>‹</PressableScale>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="t-bodyEmphasis" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{file.name}</div>
        </div>
        <a href={fileUrl(file.id, { download: true })} className="chip" style={{ textDecoration: 'none' }}>Baixar</a>
      </header>

      {isPdf && <iframe src={url} title={file.name} />}
      {isImage && <div className="viewer-body"><img src={url} alt={file.name} /></div>}
      {isText && <div className="viewer-body"><pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'var(--font-mono)', fontSize: 13, margin: 0 }}>{text}</pre></div>}
      {isVtt && (
        <div className="viewer-body">
          <input
            value={q} onChange={(e) => setQ(e.target.value)}
            placeholder="Buscar na transcrição…"
            style={{ width: '100%', padding: '10px 12px', marginBottom: 'var(--space-md)', background: 'var(--surface-muted)', color: 'var(--text)', border: '1px solid var(--border)', borderRadius: 'var(--radius-md)', outline: 'none' }}
          />
          {q.trim() && <MetaLabel>{filtered.length} {filtered.length === 1 ? 'TRECHO' : 'TRECHOS'}</MetaLabel>}
          <div style={{ marginTop: 8 }}>
            {filtered.map((c, i) => (
              <div key={i} className="cue">
                <time>{clockLabel(c.start)}</time>
                <span className="t-body">{highlight(c.text, q)}</span>
              </div>
            ))}
            {!filtered.length && <p className="t-body tsec">Nada encontrado.</p>}
          </div>
        </div>
      )}
      {!isPdf && !isVtt && !isText && !isImage && (
        <div className="viewer-body">
          <p className="t-body tsec">Este tipo não abre aqui. <a href={fileUrl(file.id, { download: true })} style={{ color: 'var(--brand-fallback)' }}>Baixe o arquivo</a> para abrir no seu computador.</p>
        </div>
      )}
    </div>
  )
}

function authHeader() {
  try {
    const t = localStorage.getItem('atlas_token')
    return t ? { Authorization: `Bearer ${t}` } : {}
  } catch { return {} }
}

function highlight(txt, q) {
  const needle = q.trim()
  if (!needle) return txt
  const i = txt.toLowerCase().indexOf(needle.toLowerCase())
  if (i < 0) return txt
  return <>{txt.slice(0, i)}<mark>{txt.slice(i, i + needle.length)}</mark>{txt.slice(i + needle.length)}</>
}
