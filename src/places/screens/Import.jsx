import { useMemo, useRef, useState } from 'react'
import { ScrollArea, PressableScale, MetaLabel, inputStyle } from '../../components/primitives.jsx'
import { usePlaces } from '../state.jsx'
import { PlacesHeader, Toggle } from '../components/bits.jsx'
import Icon from '../components/Icon.jsx'
import { parseCsv, rowsToPlaces } from '../lib/csv-import.js'
import { importPlaces, allPlaces } from '../db/places-repo.js'
import { importJson } from '../lib/places-export.js'
import { api } from '../../api/client.js'

const CSV_EXAMPLE = `Nome,Endereço,Tipo,Nota,Qtd Visitas,Data Primeira Visita,Data Ultima Visita,Com Quem?,Poa em Dobro,Lugar Fechou?
Bar do Goms,"Av. Goethe, 80",Bar,4.5,5,2023-03-12,2025-09-20,Amigos,Sim,Não
Hashi,"Rua Padre Chagas, 240",Restaurante,5,2,10/01/2024,22/08/2024,Namorada,Não,Não`

/**
 * Importação — a porta de entrada de quem já tem a lista numa planilha.
 *
 * Duas coisas ganham na web e não existiam no app nativo: dá para SOLTAR o
 * arquivo (em vez de colar o conteúdo num campo de texto do celular) e a prévia
 * mostra o que vai entrar ANTES de escrever qualquer coisa.
 */
export default function Import() {
  const { back, notify } = usePlaces()
  const [format, setFormat] = useState('csv')
  const [text, setText] = useState('')
  const [mode, setMode] = useState('merge')
  const [geocode, setGeocode] = useState(false)
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState(null)
  const fileRef = useRef(null)

  const preview = useMemo(() => {
    if (format !== 'csv' || !text.trim()) return null
    try { return parseCsv(text) } catch { return null }
  }, [text, format])

  const readFile = async (file) => {
    if (!file) return
    setText(await file.text())
    setFormat(/\.json$/i.test(file.name) ? 'json' : 'csv')
  }

  const handleImport = async () => {
    if (!text.trim()) { notify('Cole ou solte o arquivo antes de importar.'); return }
    setRunning(true)
    try {
      if (format === 'json') {
        const r = await importJson(text, mode)
        notify(`Importados: ${r.places} lugares, ${r.lists} listas.`)
        back()
        return
      }

      const parsed = parseCsv(text)
      if (!parsed.rows.length) { notify('Nenhum lugar encontrado no CSV.'); setRunning(false); return }
      const entries = rowsToPlaces(parsed.rows, () => crypto.randomUUID())

      if (geocode) {
        // Em série e sem pressa: o Nominatim aceita ~1 req/s, e o Worker cacheia
        // no D1, então uma segunda importação da mesma planilha custa zero.
        for (let i = 0; i < entries.length; i++) {
          const e = entries[i]
          setProgress({ done: i, total: entries.length })
          if (!e.place.address) continue
          try {
            const r = await api.geocode(e.place.address)
            if (r?.lat != null) { e.place.lat = r.lat; e.place.lng = r.lng }
            // A pausa é só quando o servidor fez UMA consulta. Endereço difícil
            // já sai de lá com as variantes espaçadas em ~1,1 s por conta dele —
            // dormir de novo aqui dobraria o tempo da planilha inteira.
            if (!r?.cached && (r?.tried || 1) <= 1) await new Promise((res) => setTimeout(res, 1100))
          } catch { /* uma linha sem coordenada não invalida a importação */ }
        }
        setProgress(null)
      }

      // "Juntar" descarta o que já existe pelo par nome+endereço: reimportar a
      // mesma planilha é o acidente mais provável, e ele não pode duplicar tudo.
      let toWrite = entries
      if (mode === 'merge') {
        const seen = new Set((await allPlaces()).map((p) => `${p.name.toLowerCase().trim()}|${(p.address || '').toLowerCase().trim()}`))
        toWrite = entries.filter((e) => !seen.has(`${e.place.name.toLowerCase().trim()}|${e.place.address.toLowerCase().trim()}`))
      }

      await importPlaces(toWrite)
      const skipped = entries.length - toWrite.length
      notify(
        `Importados: ${toWrite.length} ${toWrite.length === 1 ? 'lugar' : 'lugares'}` +
        (skipped ? ` · ${skipped} já existiam` : '') +
        (parsed.errors.length ? ` · ${parsed.errors.length} linha(s) ignoradas` : '')
      )
      back()
    } catch (e) {
      notify(e?.message || 'Erro ao importar.')
      setRunning(false)
      setProgress(null)
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <PlacesHeader title="Importar" meta="Planilha ou backup" onBack={back} />
      <ScrollArea>
        <MetaLabel>Formato</MetaLabel>
        <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
          {[
            { v: 'csv', l: 'CSV', d: 'Planilha de lugares' },
            { v: 'json', l: 'JSON', d: 'Backup completo' }
          ].map((opt) => {
            const on = format === opt.v
            return (
              <PressableScale
                key={opt.v}
                onClick={() => setFormat(opt.v)}
                aria-pressed={on}
                style={{
                  flex: 1, padding: '12px 10px', borderRadius: 'var(--radius-md)', textAlign: 'left',
                  border: `1px solid ${on ? 'var(--accent)' : 'var(--border)'}`,
                  background: on ? 'var(--accent)' : 'var(--surface)',
                  color: on ? 'var(--accent-text)' : 'var(--text)'
                }}
              >
                <span className="t-cardTitle" style={{ display: 'block', fontSize: 15 }}>{opt.l}</span>
                <span className="t-microLabel uppercase" style={{ opacity: 0.75 }}>{opt.d}</span>
              </PressableScale>
            )
          })}
        </div>

        <div
          className="places-drop"
          onDragOver={(e) => { e.preventDefault(); e.currentTarget.dataset.over = '' }}
          onDragLeave={(e) => { delete e.currentTarget.dataset.over }}
          onDrop={(e) => {
            e.preventDefault()
            delete e.currentTarget.dataset.over
            readFile(e.dataTransfer.files?.[0])
          }}
          onClick={() => fileRef.current?.click()}
        >
          <input
            ref={fileRef} type="file" accept=".csv,.json,.txt,text/csv,application/json" hidden
            onChange={(e) => { readFile(e.target.files?.[0]); e.target.value = '' }}
          />
          <Icon name="upload" size={22} />
          <span className="t-bodyEmphasis" style={{ marginTop: 8 }}>Solte o arquivo aqui</span>
          <MetaLabel>ou toque para escolher · .csv ou .json</MetaLabel>
        </div>

        <div style={{ marginTop: 'var(--space-lg)' }}>
          <MetaLabel>… ou cole o conteúdo</MetaLabel>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={format === 'csv' ? CSV_EXAMPLE : '{ "places": [ … ] }'}
            spellCheck={false}
            style={{
              ...inputStyle, marginTop: 8, minHeight: 150, resize: 'vertical',
              fontFamily: 'var(--font-mono)', fontSize: 12, lineHeight: 1.6, whiteSpace: 'pre'
            }}
          />
        </div>

        {preview && (
          <div className="card" style={{ marginTop: 'var(--space-md)' }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
              <span className="t-bigNumber" style={{ fontSize: 28 }}>{preview.rows.length}</span>
              <MetaLabel>{preview.rows.length === 1 ? 'lugar reconhecido' : 'lugares reconhecidos'}</MetaLabel>
            </div>
            {preview.errors.length > 0 && (
              <p className="t-body tsec" style={{ fontSize: 13, margin: '6px 0 0' }}>
                {preview.errors.length} linha(s) sem nome serão ignoradas.
              </p>
            )}
            {preview.rows.length > 0 && (
              <div style={{ marginTop: 'var(--space-sm)', display: 'flex', flexDirection: 'column', gap: 4 }}>
                {preview.rows.slice(0, 4).map((r, i) => (
                  <div key={i} className="t-meta tsec clamp-1">
                    {r.name} · {r.visitCount}× · {r.rating || '—'}★
                  </div>
                ))}
                {preview.rows.length > 4 && <MetaLabel>e mais {preview.rows.length - 4}…</MetaLabel>}
              </div>
            )}
          </div>
        )}

        <div style={{ marginTop: 'var(--space-lg)' }}>
          <MetaLabel>Como aplicar</MetaLabel>
          <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
            <Toggle active={mode === 'merge'} label="Juntar ao que já existe" onClick={() => setMode('merge')} />
            <Toggle active={mode === 'replace'} label="Substituir tudo" onClick={() => setMode('replace')} />
          </div>
          {mode === 'replace' && (
            <p className="t-body tsec" style={{ fontSize: 13, marginTop: 8 }}>
              “Substituir” não apaga o que existe — ele deixa de pular os repetidos. Para zerar mesmo, use “Apagar todos os lugares” em Configurações.
            </p>
          )}
        </div>

        {format === 'csv' && (
          <PressableScale
            onClick={() => setGeocode((g) => !g)}
            className="card"
            style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 'var(--space-md)', width: '100%', textAlign: 'left' }}
          >
            <span className="task-check" data-done={geocode ? '' : undefined}>
              {geocode && <Icon name="check" size={12} />}
            </span>
            <span style={{ flex: 1 }}>
              <span className="t-bodyEmphasis" style={{ display: 'block' }}>Buscar as coordenadas dos endereços</span>
              <MetaLabel>Põe os lugares no mapa · ~1 segundo por endereço novo</MetaLabel>
            </span>
          </PressableScale>
        )}

        {progress && (
          <div style={{ marginTop: 'var(--space-md)' }}>
            <div className="places-progress"><span style={{ width: `${(progress.done / progress.total) * 100}%` }} /></div>
            <div style={{ marginTop: 6 }}>
              <MetaLabel>Localizando endereços · {progress.done} de {progress.total}</MetaLabel>
            </div>
          </div>
        )}

        <PressableScale
          onClick={handleImport}
          disabled={running || !text.trim()}
          className="btn btn-grad btn-block"
          style={{ marginTop: 'var(--space-xl)', padding: '15px 20px' }}
        >
          <Icon name="upload" size={16} /> {running ? 'Importando…' : 'Importar'}
        </PressableScale>

        {format === 'csv' && (
          <details style={{ marginTop: 'var(--space-lg)' }}>
            <summary className="t-label" style={{ cursor: 'pointer', color: 'var(--text-secondary)' }}>
              Colunas que o CSV entende
            </summary>
            <p className="t-body tsec" style={{ fontSize: 13 }}>
              Nome (obrigatório), Endereço, Tipo, Nota, Qtd Visitas, Data Primeira Visita, Data Última Visita,
              Com Quem?, Poa em Dobro, Lugar Fechou?. Separador vírgula, ponto e vírgula ou tabulação; datas em
              ISO, dd/mm/aaaa, mm/aaaa ou só o ano.
            </p>
            <pre className="places-code">{CSV_EXAMPLE}</pre>
          </details>
        )}
      </ScrollArea>
    </div>
  )
}
