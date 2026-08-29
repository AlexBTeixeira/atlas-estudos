import { useEffect, useMemo, useState } from 'react'
import { ScrollArea, PressableScale, MetaLabel, Field, inputStyle } from '../../components/primitives.jsx'
import { usePlaces } from '../state.jsx'
import { PlacesHeader, PhotoPicker } from '../components/bits.jsx'
import Icon from '../components/Icon.jsx'
import { saveVisit, deletePhotoRow } from '../db/places-repo.js'
import { addPhotos } from '../lib/photos.js'
import { COMPANIONS, toggleCompanion, visitCompanions, companionsSummary } from '../lib/companions.js'

const RATING_LABEL = ['Toque para avaliar', 'Ruim', 'Regular', 'Bom', 'Muito bom', 'Excelente']
const RATING_COPY = ['', 'Vou anotar pra lembrar.', 'Tinha potencial.', 'Voltaria.', 'Foi muito bom.', 'Foi inesquecível.']

const dayKey = (d) => {
  // Chave do dia LOCAL. `toISOString` daria o dia em UTC e, às 21h de Porto
  // Alegre, "hoje" viraria amanhã — o jantar de hoje ficaria datado errado.
  const off = d.getTimezoneOffset()
  return new Date(d.getTime() - off * 60000).toISOString().split('T')[0]
}

export default function VisitForm({ placeId, visitId }) {
  const { places, back, notify } = usePlaces()
  const place = places.find((p) => p.id === placeId)
  const editing = visitId ? place?.visits.find((v) => v.id === visitId) : null

  const [rating, setRating] = useState(0)
  const [comment, setComment] = useState('')
  const [date, setDate] = useState(() => dayKey(new Date()))
  const [companions, setCompanions] = useState([])
  const [poaEmDobro, setPoaEmDobro] = useState(false)
  const [saving, setSaving] = useState(false)
  const [photoBusy, setPhotoBusy] = useState(false)
  const [success, setSuccess] = useState(false)
  const [draftId] = useState(() => visitId || crypto.randomUUID())

  const photos = useMemo(
    () => (place?.photos || []).filter((ph) => ph.visit_id === draftId),
    [place, draftId]
  )

  useEffect(() => {
    if (!editing) return
    setRating(editing.rating)
    setComment(editing.comment || '')
    setDate(String(editing.date).split('T')[0])
    setCompanions(visitCompanions(editing))
    setPoaEmDobro(!!editing.poa_em_dobro)
  }, [visitId]) // eslint-disable-line react-hooks/exhaustive-deps

  /** Hoje, ontem e o último sábado — cobre quase toda visita registrada em atraso. */
  const dateOptions = useMemo(() => {
    const today = new Date()
    const yest = new Date(); yest.setDate(today.getDate() - 1)
    const sat = new Date(); sat.setDate(today.getDate() - ((today.getDay() + 1) % 7))
    const seen = new Set()
    const opts = []
    for (const [d, label] of [[today, 'Hoje'], [yest, 'Ontem'], [sat, 'Sábado']]) {
      const key = dayKey(d)
      if (seen.has(key)) continue
      seen.add(key)
      opts.push({ id: key, label, sub: d.toLocaleDateString('pt-BR', { weekday: 'short', day: 'numeric', month: 'short' }) })
    }
    return opts
  }, [])

  const handleSave = async () => {
    if (rating === 0) { notify('Escolha uma nota para esta visita.'); return }
    setSaving(true)
    try {
      await saveVisit(placeId, {
        id: draftId,
        // Meio-dia local: a visita não tem hora, e gravar meia-noite faz qualquer
        // conversão de fuso empurrar a data para o dia anterior.
        date: new Date(`${date}T12:00:00`).toISOString(),
        rating,
        comment,
        companions,
        poa_em_dobro: poaEmDobro
      })
      if (visitId) {
        notify('Visita atualizada.')
        back()
      } else {
        setSuccess(true)
        setTimeout(back, 1800)
      }
    } catch {
      notify('Erro ao salvar a visita.')
      setSaving(false)
    }
  }

  if (!place) {
    return <div style={{ display: 'grid', placeItems: 'center', flex: 1 }}><p className="t-body tsec">Lugar não encontrado.</p></div>
  }

  if (success) return <SuccessBurst placeName={place.name} rating={rating} />

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <PlacesHeader
        title={visitId ? 'Editar visita' : 'Nova visita'}
        meta={place.address || place.name}
        onBack={back}
      />
      <ScrollArea>
        <h2 className="t-screenTitle" style={{ margin: 0 }}>
          Como foi no <span className="brand-word">{place.name}</span>?
        </h2>

        <div className="card" style={{ marginTop: 'var(--space-lg)', textAlign: 'center', padding: 'var(--space-lg)' }}>
          <div style={{ display: 'flex', justifyContent: 'center', gap: 4 }}>
            {[1, 2, 3, 4, 5].map((i) => (
              <PressableScale
                key={i}
                onClick={() => setRating(i)}
                aria-label={`${i} ${i === 1 ? 'estrela' : 'estrelas'}`}
                style={{ background: 'none', border: 'none', padding: 4, lineHeight: 0 }}
              >
                <BigStar filled={i <= rating} />
              </PressableScale>
            ))}
          </div>
          <div style={{ minHeight: 52, marginTop: 'var(--space-md)' }}>
            <div
              className="t-sectionTitle"
              style={{ color: rating === 0 ? 'var(--text-tertiary)' : 'var(--brand-end)' }}
            >
              {RATING_LABEL[rating]}
            </div>
            {RATING_COPY[rating] && (
              <p className="t-body tsec" style={{ margin: '4px 0 0', fontStyle: 'italic' }}>{RATING_COPY[rating]}</p>
            )}
          </div>
        </div>

        <div style={{ marginTop: 'var(--space-lg)' }}>
          <MetaLabel>Quando?</MetaLabel>
          <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
            {dateOptions.map((d) => {
              const on = date === d.id
              return (
                <PressableScale
                  key={d.id}
                  onClick={() => setDate(d.id)}
                  aria-pressed={on}
                  style={{
                    flex: 1, padding: '10px 6px', borderRadius: 'var(--radius-md)',
                    border: `1px solid ${on ? 'var(--accent)' : 'var(--border)'}`,
                    background: on ? 'var(--accent)' : 'var(--surface)',
                    color: on ? 'var(--accent-text)' : 'var(--text)'
                  }}
                >
                  <span className="t-cardTitle" style={{ display: 'block', fontSize: 14 }}>{d.label}</span>
                  <span className="t-microLabel uppercase" style={{ opacity: 0.7 }}>{d.sub}</span>
                </PressableScale>
              )
            })}
          </div>
          <input
            type="date"
            value={date}
            max={dayKey(new Date())}
            onChange={(e) => setDate(e.target.value)}
            style={{ ...inputStyle, marginTop: 8 }}
            aria-label="Data da visita"
          />
        </div>

        {/* Com quem? — SELEÇÃO MÚLTIPLA.
            Era um valor só, e isso obrigava a mentir em toda ida que teve mais
            de uma companhia: jantar com a namorada e a família virava um dos
            dois. "Sozinho" continua exclusivo, porque marcá-lo junto com
            "amigos" não descreve ida nenhuma (ver lib/companions.js). */}
        <div style={{ marginTop: 'var(--space-lg)' }}>
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 'var(--space-sm)' }}>
            <MetaLabel>Com quem?</MetaLabel>
            <span className="t-label tsec clamp-1" style={{ fontSize: 12, minWidth: 0, textAlign: 'right' }}>
              {companions.length ? companionsSummary(companions) : 'pode marcar mais de um'}
            </span>
          </div>
          <div className="companion-grid">
            {COMPANIONS.map((opt) => {
              const on = companions.includes(opt.v)
              return (
                <PressableScale
                  key={opt.v}
                  onClick={() => setCompanions((c) => toggleCompanion(c, opt.v))}
                  aria-pressed={on}
                  style={{
                    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4,
                    padding: '11px 4px', borderRadius: 'var(--radius-md)',
                    border: `1px solid ${on ? 'var(--accent)' : 'var(--border)'}`,
                    background: on ? 'var(--accent)' : 'var(--surface)',
                    color: on ? 'var(--accent-text)' : 'var(--text)'
                  }}
                >
                  <Icon name={opt.icon} size={15} />
                  <span className="t-label" style={{ fontSize: 11 }}>{opt.label}</span>
                </PressableScale>
              )
            })}
          </div>
        </div>

        <PressableScale
          onClick={() => setPoaEmDobro((v) => !v)}
          className="card"
          style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 'var(--space-lg)', width: '100%', textAlign: 'left' }}
        >
          <span className="task-check" data-done={poaEmDobro ? '' : undefined}>
            {poaEmDobro && <Icon name="check" size={12} />}
          </span>
          <span style={{ flex: 1 }}>
            <span className="t-bodyEmphasis" style={{ display: 'block' }}>Poa em Dobro</span>
            <MetaLabel>Cupom usado nesta visita</MetaLabel>
          </span>
        </PressableScale>

        <div style={{ marginTop: 'var(--space-lg)' }}>
          <MetaLabel>Fotos</MetaLabel>
          <div style={{ marginTop: 8 }}>
            <PhotoPicker
              photos={photos}
              busy={photoBusy}
              onAdd={async (files) => {
                setPhotoBusy(true)
                try { await addPhotos(placeId, draftId, files) } finally { setPhotoBusy(false) }
              }}
              onRemove={(p) => deletePhotoRow(p)}
            />
          </div>
        </div>

        <Field label="O que aconteceu?" style={{ marginTop: 'var(--space-lg)' }}>
          <textarea
            style={{ ...inputStyle, minHeight: 110, resize: 'vertical', fontFamily: 'var(--font-text)' }}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="O que pediu? Com quem foi? Algo pra lembrar?"
          />
        </Field>

        <PressableScale
          onClick={handleSave}
          disabled={saving || rating === 0}
          className="btn btn-grad btn-block"
          style={{ marginTop: 'var(--space-xl)', padding: '15px 20px' }}
        >
          <Icon name="check" size={16} /> {saving ? 'Salvando…' : visitId ? 'Salvar alterações' : 'Registrar visita'}
        </PressableScale>
      </ScrollArea>
    </div>
  )
}

/** Estrela grande do formulário: preenchida ganha o degradê de marca (momento especial). */
function BigStar({ filled }) {
  return (
    <svg width="42" height="42" viewBox="0 0 24 24" aria-hidden="true">
      <defs>
        <linearGradient id="visit-star" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="var(--brand-start)" />
          <stop offset="100%" stopColor="var(--brand-end)" />
        </linearGradient>
      </defs>
      <path
        d="M12 3l2.6 5.9 6.4.7-4.8 4.3 1.4 6.3L12 17l-5.6 3.2 1.4-6.3L3 9.6l6.4-.7z"
        fill={filled ? 'url(#visit-star)' : 'none'}
        stroke={filled ? 'none' : 'var(--border-strong)'}
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/**
 * Celebração ao registrar a visita — um dos "momentos especiais" em que o
 * degradê de marca pode aparecer inteiro (§7.1). Dura menos de dois segundos e
 * a tela volta sozinha: é uma recompensa, não um passo a mais.
 */
function SuccessBurst({ placeName, rating }) {
  const message =
    rating === 5 ? 'Foi inesquecível.'
    : rating >= 4 ? 'Foi muito bom.'
    : rating >= 3 ? 'Voltaria.'
    : 'Anotado.'
  return (
    <div className="visit-success">
      <span className="visit-success-bloom" />
      <span className="visit-success-stamp"><Icon name="check" size={38} /></span>
      <div style={{ textAlign: 'center', marginTop: 'var(--space-xl)' }}>
        <MetaLabel>Visita registrada</MetaLabel>
        <div className="t-bigNumber" style={{ fontSize: 42, marginTop: 8 }}>
          <span style={{ color: 'var(--brand-end)' }}>+1</span> ponto
        </div>
        <div className="t-bigNumber" style={{ fontSize: 42 }}>no atlas.</div>
        <p className="t-body tsec" style={{ fontStyle: 'italic', marginTop: 'var(--space-lg)' }}>{message}</p>
        <MetaLabel>{placeName}</MetaLabel>
      </div>
    </div>
  )
}
