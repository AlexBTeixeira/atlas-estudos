import { useMemo } from 'react'
import { ScrollArea, MetaLabel } from '../../components/primitives.jsx'
import { usePlaces } from '../state.jsx'
import { PlacesHeader } from '../components/bits.jsx'
import Icon from '../components/Icon.jsx'
import { PLACE_ACHIEVEMENTS } from '../lib/achievements.js'

/**
 * Conquistas de Lugares.
 *
 * A conferência NÃO acontece aqui — roda em `state.jsx` sempre que os dados
 * mudam. No app nativo era esta tela que desbloqueava, então quem nunca entrava
 * nela nunca ganhava nada, e a "conquista" chegava toda de uma vez na primeira
 * visita à aba. Aqui a tela só mostra o que já foi decidido.
 */
export default function Achievements() {
  const { unlockedAchievements, back } = usePlaces()
  const unlocked = useMemo(
    () => new Map(unlockedAchievements.map((a) => [a.id, a.unlocked_at])),
    [unlockedAchievements]
  )
  const done = PLACE_ACHIEVEMENTS.filter((a) => unlocked.has(a.id)).length
  const total = PLACE_ACHIEVEMENTS.length
  const pct = Math.round((done / total) * 100)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <PlacesHeader title="Conquistas" meta="Seu progresso" onBack={back} />
      <ScrollArea>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 2 }}>
          <span className="t-bigNumber" style={{ fontSize: 52, color: 'var(--brand-end)' }}>{done}</span>
          <span className="t-bigNumber tter" style={{ fontSize: 52 }}>/{total}</span>
        </div>
        <p className="t-body tsec" style={{ margin: '4px 0 0' }}>conquistas desbloqueadas</p>

        <div className="places-progress" style={{ marginTop: 'var(--space-md)' }}>
          <span style={{ width: `${pct}%` }} />
        </div>
        <div style={{ marginTop: 6 }}><MetaLabel>{pct}% completo</MetaLabel></div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 'var(--space-xl)' }}>
          {PLACE_ACHIEVEMENTS.map((a) => {
            const at = unlocked.get(a.id)
            return (
              <div key={a.id} className="card places-achievement" data-unlocked={at ? '' : undefined}>
                {/* Só a conquista DESBLOQUEADA recebe o degradê. É o "momento
                    especial" do §7.1 — se todas brilhassem, nenhuma brilharia. */}
                <span className="places-achievement-badge">
                  <Icon name={at ? a.glyph : 'lock'} size={18} />
                </span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span className="t-cardTitle" style={{ display: 'block', fontSize: 15 }}>{a.title}</span>
                  <span className="t-body tsec" style={{ display: 'block', fontSize: 13, marginTop: 2 }}>{a.description}</span>
                  {at && (
                    <span style={{ display: 'block', marginTop: 4 }}>
                      <MetaLabel micro>
                        {new Date(at).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' })}
                      </MetaLabel>
                    </span>
                  )}
                </span>
              </div>
            )
          })}
        </div>
      </ScrollArea>
    </div>
  )
}
