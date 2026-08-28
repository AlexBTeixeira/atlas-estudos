import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db.js'
import { buildGraph, neighborIndex, normalizeKey, GRAPH_DEFAULTS } from '../lib/graph.js'
import { createSimulation, bounds } from '../lib/force.js'
import { relativeFromNow } from '../lib/time.js'
import { useApp } from '../state/store.jsx'
import { Screen, ScreenHeader, MetaLabel, PressableScale, EmptyState } from '../components/primitives.jsx'
import CategoryGlyph from '../components/CategoryGlyph.jsx'
import NotesViewToggle from '../components/NotesViewToggle.jsx'

/**
 * Grafo de conhecimento — a "constelação" das notas.
 *
 * Cada nota é um nó; cursos são hubs (desenhados na FORMA da categoria, nunca por
 * cor — ESPEC §7.5); as arestas são: nota→curso (agrupamento), nota↔nota por tags
 * em comum, e nota→nota por link explícito `[[Título]]`. O layout é uma simulação
 * de forças caseira (src/lib/force.js) com coesão por curso, então cada disciplina
 * se junta num aglomerado próprio sem precisar de cor para diferenciar.
 */
/** O que atrai os nós entre si — o "imã" do layout. */
const GROUPINGS = [
  { key: 'curso', label: 'Curso' },
  { key: 'assunto', label: 'Assunto' },
  { key: 'livre', label: 'Livre' }
]

/**
 * Cor de um agrupamento — dentro da faixa da MARCA, não no espectro inteiro.
 *
 * O degradê do Atlas vai do musgo (~101°) ao anil (~223°); as cores dos
 * aglomerados moram nessa mesma faixa de 122°, com saturação baixa. A cor aqui
 * é dado (a que grupo o nó pertence), e um arco-íris entregaria esse dado ao
 * custo de o mapa deixar de parecer parte do app — que é preto e branco por
 * princípio (ESPEC §7.5). Verde, teal, azul-acinzentado e anil bastam para
 * separar, e o mapa continua sóbrio.
 *
 * Os matizes são distribuídos pela QUANTIDADE de grupos, não por um passo fixo:
 * numa faixa estreita, quatro cursos precisam dos 122° inteiros entre si, e um
 * incremento constante desperdiçaria metade da faixa. O índice 0 (maior
 * aglomerado) fica no verde da própria marca. A luminosidade alterna de leve
 * entre índices vizinhos — é o que salva a distinção quando são muitos grupos e
 * a faixa fica apertada.
 */
const BRAND_HUE = 101   // musgo (#5a7d4a)
const BRAND_SPAN = 122  // até o anil (#3a5fbf, ~223°)

/** Além de ~12 tons a faixa não separa mais nada, então ela recomeça. */
const HUE_SLOTS = 12
export function groupHue(index, total = 1) {
  const slots = Math.max(2, Math.min(HUE_SLOTS, total))
  return Math.round(BRAND_HUE + ((index % slots) / (slots - 1)) * BRAND_SPAN)
}
function groupColor(index, total, dark, alpha = 1) {
  const h = groupHue(index, total)
  const s = dark ? 30 : 32
  const l = (dark ? 60 : 40) + (index % 2 ? (dark ? 8 : -7) : 0)
  return alpha >= 1 ? `hsl(${h}, ${s}%, ${l}%)` : `hsla(${h}, ${s}%, ${l}%, ${alpha})`
}

export default function Graph() {
  const { openNote, openCourse } = useApp()
  const notes = useLiveQuery(() => db.notes.toArray(), [], [])
  const courses = useLiveQuery(() => db.courses.toArray(), [], [])

  const [opts, setOpts] = useState(GRAPH_DEFAULTS)
  // Fora de `opts`: pintar é decisão de tela e não pode custar a reconstrução do grafo.
  const [colorGroups, setColorGroups] = useState(true)
  const [courseFilter, setCourseFilter] = useState(null)
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState(null)
  const [panelOpen, setPanelOpen] = useState(false)
  const fitRef = useRef(null)
  const registerFit = useCallback((fn) => { fitRef.current = fn }, [])

  const courseById = useMemo(() => new Map((courses || []).map((c) => [c.id, c])), [courses])

  // Notas do filtro de curso ativo (o grafo inteiro é reconstruído a partir disso).
  const scopedNotes = useMemo(() => {
    const list = notes || []
    if (!courseFilter) return list
    if (courseFilter === 'sem-curso') return list.filter((n) => !n.course_id)
    return list.filter((n) => n.course_id === courseFilter)
  }, [notes, courseFilter])

  const graph = useMemo(
    () => buildGraph(scopedNotes, courses || [], opts),
    [scopedNotes, courses, opts]
  )

  const neighbors = useMemo(() => neighborIndex(graph.links), [graph.links])

  // Ids que casam com a busca (destaque, não filtro: o contexto ao redor continua visível).
  const matches = useMemo(() => {
    const term = normalizeKey(query)
    if (!term) return null
    const hit = new Set()
    for (const n of graph.nodes) {
      const inLabel = normalizeKey(n.label).includes(term)
      const inTags = (n.tags || []).some((t) => normalizeKey(t).includes(term))
      if (inLabel || inTags) hit.add(n.id)
    }
    return hit
  }, [query, graph.nodes])

  const selected = selectedId ? graph.nodes.find((n) => n.id === selectedId) : null
  useEffect(() => { if (selectedId && !selected) setSelectedId(null) }, [selectedId, selected])

  const onOpen = useCallback((node) => {
    if (!node) return
    if (node.kind === 'note') openNote(node.refId)
    else if (node.kind === 'course') openCourse(node.refId)
  }, [openNote, openCourse])

  const courseChips = useMemo(() => {
    const ids = new Set((notes || []).map((n) => n.course_id).filter(Boolean))
    return (courses || []).filter((c) => ids.has(c.id))
  }, [notes, courses])
  const hasLoose = (notes || []).some((n) => !n.course_id)

  const empty = (notes?.length ?? 0) === 0

  return (
    <Screen>
      <ScreenHeader
        kicker="Constelação"
        title="Grafo"
        right={<NotesViewToggle view="graph" />}
      />

      {empty ? (
        <div className="scroll-area">
          <EmptyState glyph={<CategoryGlyph shape="diamond" size={34} />}>
            O grafo aparece quando existem notas. Capture a primeira aula e a constelação começa a se formar.
          </EmptyState>
        </div>
      ) : (
        <div className="graph-screen">
          {/* Barra de controles */}
          <div className="graph-toolbar">
            <div className="graph-search">
              <SearchIcon />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Destacar por título ou tag"
                aria-label="Destacar nós"
              />
              {query && (
                <PressableScale onClick={() => setQuery('')} aria-label="Limpar" className="graph-search-clear">×</PressableScale>
              )}
            </div>

            <div className="graph-chips">
              <PressableScale onClick={() => setCourseFilter(null)} className="chip" data-active={courseFilter === null}>Tudo</PressableScale>
              {courseChips.map((c) => (
                <PressableScale key={c.id} onClick={() => setCourseFilter(c.id)} className="chip chip-wrap" data-active={courseFilter === c.id}>
                  <CategoryGlyph shape={c.shape} size={15} active={courseFilter === c.id} /> {c.name}
                </PressableScale>
              ))}
              {hasLoose && (
                <PressableScale onClick={() => setCourseFilter('sem-curso')} className="chip" data-active={courseFilter === 'sem-curso'}>Sem curso</PressableScale>
              )}
            </div>

            <div className="graph-toggles">
              {/* Agrupar por: é o que decide o "imã" do layout. Em ASSUNTO, notas de
                  cursos diferentes que compartilham tema se juntam no mesmo aglomerado. */}
              <span className="graph-toggles-label"><MetaLabel micro>Agrupar</MetaLabel></span>
              <div className="seg">
                {GROUPINGS.map((g) => (
                  <PressableScale key={g.key} onClick={() => setOpts((o) => ({ ...o, groupBy: g.key }))} className="seg-item" data-on={opts.groupBy === g.key || undefined}>
                    <span className="t-microLabel uppercase">{g.label}</span>
                  </PressableScale>
                ))}
              </div>
              <Toggle on={colorGroups} onClick={() => setColorGroups((v) => !v)}>Cores</Toggle>
              <Toggle on={opts.bridgesOnly} onClick={() => setOpts((o) => ({ ...o, bridgesOnly: !o.bridgesOnly }))}>Só pontes</Toggle>
              <Toggle on={opts.similarity} onClick={() => setOpts((o) => ({ ...o, similarity: !o.similarity }))}>Semelhança</Toggle>
              <Toggle on={opts.tagNodes} onClick={() => setOpts((o) => ({ ...o, tagNodes: !o.tagNodes }))}>Tags como nós</Toggle>
              <Toggle on={opts.wikiLinks} onClick={() => setOpts((o) => ({ ...o, wikiLinks: !o.wikiLinks }))}>Links [[ ]]</Toggle>
              <Toggle on={opts.courseHubs} onClick={() => setOpts((o) => ({ ...o, courseHubs: !o.courseHubs }))}>Hubs de curso</Toggle>
              <Toggle on={!opts.isolated} onClick={() => setOpts((o) => ({ ...o, isolated: !o.isolated }))}>Ocultar isoladas</Toggle>
            </div>
          </div>

          {/* Palco */}
          <div className="graph-stage">
            <GraphCanvas
              graph={graph}
              colorGroups={colorGroups}
              neighbors={neighbors}
              matches={matches}
              selectedId={selectedId}
              onSelect={(id) => { setSelectedId(id); setPanelOpen(!!id) }}
              onOpen={onOpen}
              registerFit={registerFit}
            />

            {/* Legenda + números */}
            <div className="graph-hud graph-hud-left">
              {colorGroups && graph.groups.length > 1 && <GroupLegend groups={graph.groups} />}
              <MetaLabel>
                {graph.stats.notes} NOTAS · {graph.stats.links} CONEXÕES
                {graph.stats.bridges > 0 ? ` · ${graph.stats.bridges} ENTRE CURSOS` : ''}
                {graph.stats.orphans > 0 ? ` · ${graph.stats.orphans} ISOLADAS` : ''}
              </MetaLabel>
            </div>

            <div className="graph-hud graph-hud-right">
              <PressableScale onClick={() => fitRef.current?.('in')} aria-label="Aproximar" className="graph-btn">+</PressableScale>
              <PressableScale onClick={() => fitRef.current?.('out')} aria-label="Afastar" className="graph-btn">−</PressableScale>
              <PressableScale onClick={() => fitRef.current?.('fit')} aria-label="Recentrar" className="graph-btn graph-btn-wide">Recentrar</PressableScale>
            </div>

            {/* Painel do nó selecionado */}
            {selected && panelOpen && (
              <NodePanel
                node={selected}
                graph={graph}
                neighbors={neighbors}
                courseById={courseById}
                onClose={() => { setPanelOpen(false); setSelectedId(null) }}
                onOpen={onOpen}
                onFocus={(id) => setSelectedId(id)}
              />
            )}
          </div>
        </div>
      )}
    </Screen>
  )
}

/**
 * Legenda das cores. Sem ela a cor é bonita e muda: o leitor vê seis nuvens
 * coloridas e não sabe qual é qual. Mostra os maiores e resume a cauda — uma
 * lista de 40 assuntos tomaria o palco inteiro para explicar o palco.
 */
const LEGEND_MAX = 6
function GroupLegend({ groups }) {
  const shown = groups.slice(0, LEGEND_MAX)
  const rest = groups.length - shown.length
  return (
    <div className="graph-legend">
      {shown.map((g) => (
        <span key={g.key} className="graph-legend-item" title={`${g.size} nós`}>
          {/* Luminosidade média: o mesmo ponto precisa se ler no fundo claro e no escuro. */}
          <span className="graph-legend-dot" style={{ background: `hsl(${groupHue(g.index, groups.length)}, 32%, 50%)` }} />
          <span className="t-microLabel uppercase">{truncate(g.label, 18)}</span>
        </span>
      ))}
      {rest > 0 && <span className="t-microLabel uppercase tter">+{rest}</span>}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Canvas + simulação                                                  */
/* ------------------------------------------------------------------ */

function GraphCanvas({ graph, colorGroups, neighbors, matches, selectedId, onSelect, onOpen, registerFit }) {
  const wrapRef = useRef(null)
  const canvasRef = useRef(null)
  const simRef = useRef(null)
  const viewRef = useRef({ k: 1, tx: 0, ty: 0 })
  const sizeRef = useRef({ w: 0, h: 0, dpr: 1 })
  const hoverRef = useRef(null)
  const rafRef = useRef(0)
  const paletteRef = useRef(null)
  const draggingRef = useRef(null)
  const pointersRef = useRef(new Map())
  const pinchRef = useRef(null)
  const stateRef = useRef({ matches, selectedId, neighbors, colorIndex: new Map(), colorOn: false, colorTotal: 1 })
  const userMovedRef = useRef(false) // a pessoa moveu a camera (pan/zoom)?
  const autoFitRef = useRef(false)   // ja reenquadrou apos assentar?
  const [hoverLabel, setHoverLabel] = useState(null)

  // Grupo → índice da cor. Um Map por render é barato (dezenas de entradas) e
  // evita procurar no array de grupos a cada nó, a cada quadro.
  const colorIndex = useMemo(
    () => new Map((graph.groups || []).map((g) => [g.key, g.index])),
    [graph.groups]
  )
  stateRef.current = {
    matches, selectedId, neighbors, colorIndex,
    colorOn: !!colorGroups, colorTotal: graph.groups?.length || 1
  }

  // ---- paleta lida dos tokens CSS (respeita claro/escuro e o override manual) ----
  const readPalette = useCallback(() => {
    const cs = getComputedStyle(document.documentElement)
    const v = (name, fallback) => (cs.getPropertyValue(name) || fallback).trim()
    paletteRef.current = {
      text: v('--text', '#111'),
      secondary: v('--text-secondary', '#666'),
      tertiary: v('--text-tertiary', '#999'),
      border: v('--border-strong', '#ccc'),
      surface: v('--surface', '#fff'),
      bg: v('--bg', '#fafafa'),
      brandStart: v('--brand-start', '#5a7d4a'),
      brandEnd: v('--brand-end', '#3a5fbf'),
      // Claro ou escuro decide a luminosidade das cores de grupo: a mesma matiz
      // que se lê no fundo branco some no fundo preto.
      dark: isDarkColor(v('--bg', '#fafafa'))
    }
  }, [])

  useEffect(() => {
    readPalette()
    const mo = new MutationObserver(() => { readPalette(); requestDraw() })
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onScheme = () => { readPalette(); requestDraw() }
    mq.addEventListener?.('change', onScheme)
    return () => { mo.disconnect(); mq.removeEventListener?.('change', onScheme) }
  }, [readPalette])

  // ---- tamanho do canvas ----
  const didFitRef = useRef(false)
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const measure = () => {
      const r = el.getBoundingClientRect()
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      sizeRef.current = { w: r.width, h: r.height, dpr }
      const c = canvasRef.current
      if (c) {
        c.width = Math.max(1, Math.round(r.width * dpr))
        c.height = Math.max(1, Math.round(r.height * dpr))
        c.style.width = r.width + 'px'
        c.style.height = r.height + 'px'
      }
      // O primeiro enquadramento só pode acontecer aqui: no efeito de criação da
      // simulação o canvas ainda mede 0×0 (o ResizeObserver não disparou).
      if (!didFitRef.current && r.width > 1 && r.height > 1 && simRef.current) {
        didFitRef.current = true
        fit(false)
      }
      requestDraw()
    }

    measure() // medida síncrona na montagem (o ResizeObserver pode demorar/ser adiado)
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ---- (re)cria a simulação quando o grafo muda, preservando posições ----
  useEffect(() => {
    autoFitRef.current = false
    const previous = simRef.current?.positions()
    // Agrupando por assunto/livre: solta o elo com o curso e reforça o elo por tag.
    const byTopic = graph.groupBy === 'assunto'
    const sim = createSimulation(graph.nodes, graph.links, {
      previous,
      springScale: byTopic
        ? { course: 0.3, tag: 1.9, link: 1.2, similar: 1.6 }
        : graph.groupBy === 'livre'
          ? { course: 0.75, tag: 1.3, link: 1.1, similar: 1.2 }
          : { course: 1, tag: 1, link: 1, similar: 1 }
    })
    simRef.current = sim
    // Um layout inicial "a frio" evita ver a explosão dos primeiros ticks.
    const warm = previous ? 24 : 130
    for (let i = 0; i < warm; i++) sim.tick()
    sim.reheat(previous ? 0.3 : 0.55)
    if (!previous && sizeRef.current.w > 1) { didFitRef.current = true; fit(false) }
    startLoop()
    return () => cancelAnimationFrame(rafRef.current)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph])

  // Redesenha quando muda destaque/seleção/pintura (sem reaquecer o layout).
  useEffect(() => { requestDraw() }, [matches, selectedId, colorGroups])

  /* ---------- transform ---------- */
  const toWorld = (sx, sy) => {
    const { k, tx, ty } = viewRef.current
    return { x: (sx - tx) / k, y: (sy - ty) / k }
  }

  function fit(animate = true) {
    const sim = simRef.current
    const { w, h } = sizeRef.current
    if (!sim || !sim.nodes.length || !w || !h) return
    const b = bounds(sim.nodes)
    // Margem proporcional: num palco baixo, 56px fixos comiam um terço da altura
    // e o grafo ficava minúsculo no meio da tela.
    const pad = Math.max(22, Math.min(56, Math.min(w, h) * 0.09))
    const k = Math.max(0.18, Math.min(2.2, Math.min((w - pad * 2) / Math.max(1, b.maxX - b.minX), (h - pad * 2) / Math.max(1, b.maxY - b.minY))))
    const cx = (b.minX + b.maxX) / 2
    const cy = (b.minY + b.maxY) / 2
    const target = { k, tx: w / 2 - cx * k, ty: h / 2 - cy * k }
    if (!animate) { viewRef.current = target; requestDraw(); return }
    animateView(target)
  }

  const animRef = useRef(0)
  function animateView(target) {
    cancelAnimationFrame(animRef.current)
    const from = { ...viewRef.current }
    const t0 = performance.now()
    const dur = 320
    const step = (now) => {
      const p = Math.min(1, (now - t0) / dur)
      const e = 1 - Math.pow(1 - p, 3)
      viewRef.current = {
        k: from.k + (target.k - from.k) * e,
        tx: from.tx + (target.tx - from.tx) * e,
        ty: from.ty + (target.ty - from.ty) * e
      }
      requestDraw()
      if (p < 1) animRef.current = requestAnimationFrame(step)
    }
    animRef.current = requestAnimationFrame(step)
  }

  function zoomBy(factor, cx, cy) {
    const v = viewRef.current
    const { w, h } = sizeRef.current
    const px = cx ?? w / 2
    const py = cy ?? h / 2
    const k = Math.max(0.12, Math.min(4, v.k * factor))
    viewRef.current = { k, tx: px - ((px - v.tx) / v.k) * k, ty: py - ((py - v.ty) / v.k) * k }
    requestDraw()
  }

  useEffect(() => {
    registerFit?.((what) => {
      userMovedRef.current = what !== 'fit'
      if (what === 'in') zoomBy(1.28)
      else if (what === 'out') zoomBy(1 / 1.28)
      else fit(true)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [registerFit])

  /* ---------- loop ---------- */
  function startLoop() {
    cancelAnimationFrame(rafRef.current)
    const frame = () => {
      const sim = simRef.current
      if (!sim) return
      const alive = !sim.settled() || draggingRef.current
      if (alive) sim.tick()
      draw()
      if (alive) {
        rafRef.current = requestAnimationFrame(frame)
      } else {
        rafRef.current = 0
        // Assentou: reenquadra uma vez, a não ser que a pessoa já tenha
        // movido a câmera (aí a posição escolhida por ela é preservada).
        if (!autoFitRef.current && !userMovedRef.current) {
          autoFitRef.current = true
          fit(true)
        }
      }
    }
    rafRef.current = requestAnimationFrame(frame)
  }

  function requestDraw() {
    if (rafRef.current) return // o loop já vai desenhar
    rafRef.current = requestAnimationFrame(() => { rafRef.current = 0; draw() })
  }

  function kick() {
    simRef.current?.reheat(0.35)
    if (!rafRef.current) startLoop()
  }

  /* ---------- hit test ---------- */
  function nodeAt(sx, sy) {
    const sim = simRef.current
    if (!sim) return null
    const { k } = viewRef.current
    const p = toWorld(sx, sy)
    const slack = 6 / k
    let best = null
    let bestD = Infinity
    for (const n of sim.nodes) {
      const d = Math.hypot(n.x - p.x, n.y - p.y)
      if (d <= n.r + slack && d < bestD) { best = n; bestD = d }
    }
    return best
  }

  /* ---------- ponteiro ---------- */
  useEffect(() => {
    const el = canvasRef.current
    if (!el) return

    const local = (e) => {
      const r = el.getBoundingClientRect()
      return { x: e.clientX - r.left, y: e.clientY - r.top }
    }

    const onPointerDown = (e) => {
      el.setPointerCapture?.(e.pointerId)
      const p = local(e)
      pointersRef.current.set(e.pointerId, p)

      if (pointersRef.current.size === 2) { // pinça: começa o zoom
        const [a, b] = [...pointersRef.current.values()]
        pinchRef.current = { d: Math.hypot(a.x - b.x, a.y - b.y), k: viewRef.current.k }
        draggingRef.current = null
        return
      }

      const hit = nodeAt(p.x, p.y)
      draggingRef.current = {
        node: hit, start: p, last: p, moved: 0,
        pan: !hit ? { ...viewRef.current } : null
      }
      if (hit) { hit.fx = hit.x; hit.fy = hit.y; kick() }
    }

    const onPointerMove = (e) => {
      const p = local(e)
      if (pointersRef.current.has(e.pointerId)) pointersRef.current.set(e.pointerId, p)

      // pinça
      if (pointersRef.current.size === 2 && pinchRef.current) {
        const [a, b] = [...pointersRef.current.values()]
        const d = Math.hypot(a.x - b.x, a.y - b.y)
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
        const v = viewRef.current
        userMovedRef.current = true
        const k = Math.max(0.12, Math.min(4, pinchRef.current.k * (d / (pinchRef.current.d || 1))))
        viewRef.current = { k, tx: mid.x - ((mid.x - v.tx) / v.k) * k, ty: mid.y - ((mid.y - v.ty) / v.k) * k }
        requestDraw()
        return
      }

      const drag = draggingRef.current
      if (drag) {
        drag.moved += Math.hypot(p.x - drag.last.x, p.y - drag.last.y)
        if (drag.node) {
          const w = toWorld(p.x, p.y)
          drag.node.fx = w.x; drag.node.fy = w.y
          kick()
        } else if (drag.pan) {
          userMovedRef.current = true
          viewRef.current = {
            ...viewRef.current,
            tx: drag.pan.tx + (p.x - drag.start.x),
            ty: drag.pan.ty + (p.y - drag.start.y)
          }
          requestDraw()
        }
        drag.last = p
        return
      }

      // hover
      const hit = nodeAt(p.x, p.y)
      const id = hit?.id ?? null
      if (id !== hoverRef.current) {
        hoverRef.current = id
        el.style.cursor = hit ? 'pointer' : 'grab'
        setHoverLabel(hit ? { label: hit.label, kind: hit.kind, x: p.x, y: p.y, degree: hit.degree } : null)
        requestDraw()
      } else if (hit) {
        setHoverLabel((h) => (h ? { ...h, x: p.x, y: p.y } : h))
      }
    }

    const endPointer = (e) => {
      el.releasePointerCapture?.(e.pointerId)
      pointersRef.current.delete(e.pointerId)
      if (pointersRef.current.size < 2) pinchRef.current = null

      const drag = draggingRef.current
      draggingRef.current = null
      if (!drag) return
      if (drag.node) { drag.node.fx = null; drag.node.fy = null; kick() }
      if (drag.moved < 5) {
        onSelect(drag.node ? drag.node.id : null)
        if (!drag.node) setHoverLabel(null)
      }
    }

    const onWheel = (e) => {
      e.preventDefault()
      userMovedRef.current = true
      const p = local(e)
      zoomBy(Math.pow(0.998, e.deltaY), p.x, p.y)
    }

    const onDblClick = (e) => {
      const p = local(e)
      const hit = nodeAt(p.x, p.y)
      if (hit) onOpen(hit)
    }

    const onLeave = () => {
      hoverRef.current = null
      setHoverLabel(null)
      requestDraw()
    }

    el.addEventListener('pointerdown', onPointerDown)
    el.addEventListener('pointermove', onPointerMove)
    el.addEventListener('pointerup', endPointer)
    el.addEventListener('pointercancel', endPointer)
    el.addEventListener('pointerleave', onLeave)
    el.addEventListener('wheel', onWheel, { passive: false })
    el.addEventListener('dblclick', onDblClick)
    return () => {
      el.removeEventListener('pointerdown', onPointerDown)
      el.removeEventListener('pointermove', onPointerMove)
      el.removeEventListener('pointerup', endPointer)
      el.removeEventListener('pointercancel', endPointer)
      el.removeEventListener('pointerleave', onLeave)
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('dblclick', onDblClick)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onSelect, onOpen])

  /* ---------- desenho ---------- */
  function draw() {
    const c = canvasRef.current
    const sim = simRef.current
    const pal = paletteRef.current
    if (!c || !sim || !pal) return
    const ctx = c.getContext('2d')
    const { w, h, dpr } = sizeRef.current
    const { k, tx, ty } = viewRef.current
    const { matches: mt, selectedId: sel, neighbors: nb } = stateRef.current

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, w, h)
    ctx.save()
    ctx.translate(tx, ty)
    ctx.scale(k, k)

    const focus = sel || hoverRef.current
    const near = focus ? nb.get(focus) : null

    // Cor do agrupamento a que o nó pertence (null = sem grupo ou modo mono).
    const { colorIndex, colorOn, colorTotal } = stateRef.current
    const tint = (node, alpha = 1) => {
      if (!colorOn) return null
      const i = colorIndex.get(node.colorKey)
      return i == null ? null : groupColor(i, colorTotal, pal.dark, alpha)
    }
    const dimmed = (id) => {
      if (mt && !mt.has(id)) {
        if (!focus) return true
        return !(id === focus || near?.has(id))
      }
      if (!focus) return false
      return !(id === focus || near?.has(id))
    }

    // --- arestas ---
    ctx.lineCap = 'round'
    for (const e of sim.edges) {
      const off = dimmed(e.s.id) && dimmed(e.t.id)
      const hot = focus && (e.s.id === focus || e.t.id === focus)
      ctx.beginPath()
      ctx.moveTo(e.s.x, e.s.y)
      ctx.lineTo(e.t.x, e.t.y)
      // Ponte entre cursos = traço contínuo e mais presente. Dentro do mesmo curso,
      // assunto vira tracejado e semelhança de conteúdo vira pontilhado fino — a
      // hierarquia visual conta COMO as duas notas se relacionam.
      if (e.cross) ctx.setLineDash([])
      else if (e.kind === 'tag') ctx.setLineDash([2.5, 3.5])
      else if (e.kind === 'similar') ctx.setLineDash([1, 4])
      else ctx.setLineDash([])
      const base = e.cross ? 1.35 : e.kind === 'course' ? 1 : 0.85
      ctx.lineWidth = (hot ? 1.7 : base) / Math.max(0.6, Math.min(1.4, k))
      ctx.globalAlpha = off ? 0.06 : hot ? 0.9 : e.cross ? 0.5 : e.kind === 'course' ? 0.34 : e.kind === 'similar' ? 0.16 : 0.2
      // Elo DENTRO de um grupo herda a cor do grupo; ponte entre grupos fica
      // neutra e forte — é a conexão que interessa, e pintá-la de uma das duas
      // pontas escolheria um dono para uma aresta que não tem dono.
      const same = e.s.colorKey && e.s.colorKey === e.t.colorKey
      const tinted = !hot && !e.cross && same ? tint(e.s) : null
      ctx.strokeStyle = hot || e.cross ? pal.text : (tinted || pal.border)
      ctx.stroke()
    }
    ctx.setLineDash([])
    ctx.globalAlpha = 1

    // --- nós ---
    for (const n of sim.nodes) {
      const off = dimmed(n.id)
      const isFocus = n.id === focus
      const isMatch = mt?.has(n.id)
      ctx.globalAlpha = off ? 0.14 : 1

      // A cor diz A QUE GRUPO o nó pertence. O resto da linguagem visual continua
      // valendo por cima dela: a FORMA ainda é a categoria do curso, e o
      // preenchido/vazado ainda é enriquecida/rascunho.
      const color = tint(n)

      if (n.kind === 'course') {
        // hub do curso: a FORMA da categoria, preenchida pela superfície
        ctx.beginPath()
        traceShape(ctx, n.shape, n.x, n.y, n.r)
        ctx.fillStyle = pal.surface
        ctx.fill()
        ctx.lineWidth = color ? 2.2 : 1.7
        ctx.strokeStyle = isFocus ? pal.text : (color || pal.secondary)
        ctx.stroke()
      } else if (n.kind === 'tag') {
        ctx.beginPath()
        traceShape(ctx, 'diamond', n.x, n.y, n.r)
        ctx.lineWidth = 1.2
        ctx.strokeStyle = pal.tertiary
        ctx.stroke()
      } else {
        ctx.beginPath()
        ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2)
        // nota enriquecida = tinta cheia; rascunho = contorno (peso visual = maturidade)
        if (n.enriched) {
          ctx.fillStyle = isFocus ? pal.text : (color || pal.secondary)
          ctx.fill()
        } else {
          ctx.fillStyle = pal.bg
          ctx.fill()
          ctx.lineWidth = color ? 1.8 : 1.4
          ctx.strokeStyle = isFocus ? pal.text : (color || pal.tertiary)
          ctx.stroke()
        }
      }

      // anel de destaque (busca / seleção) — único ponto com o degradê de marca
      if (!off && (isFocus || isMatch)) {
        const g = ctx.createLinearGradient(n.x - n.r * 2, n.y - n.r * 2, n.x + n.r * 2, n.y + n.r * 2)
        g.addColorStop(0, pal.brandStart)
        g.addColorStop(1, pal.brandEnd)
        ctx.beginPath()
        ctx.arc(n.x, n.y, n.r + 4.5, 0, Math.PI * 2)
        ctx.lineWidth = isFocus ? 2.2 : 1.5
        ctx.strokeStyle = g
        ctx.globalAlpha = isFocus ? 0.95 : 0.65
        ctx.stroke()
      }
    }
    ctx.globalAlpha = 1

    /* --- rótulos, com desobstrução ---
     * Rótulo que cairia em cima de outro simplesmente não é desenhado. Numa
     * região densa, dez nomes empilhados não são dez informações: são uma
     * mancha em que nenhum dos dez se lê. A ordem de prioridade decide quem
     * fica — o nó em foco sempre, depois cursos, depois o que a busca casou e
     * por fim os maiores. Aproximar o zoom continua revelando o resto.
     */
    ctx.textAlign = 'center'
    ctx.textBaseline = 'top'
    ctx.lineJoin = 'round'
    const candidates = []
    for (const n of sim.nodes) {
      const isFocus = n.id === focus
      const isMatch = !!mt?.has(n.id)
      const show = isFocus || isMatch || n.kind === 'course' || (k > 0.95 && n.degree > 0) || k > 1.5
      if (!show || dimmed(n.id)) continue
      candidates.push({ n, isFocus, rank: isFocus ? 3 : n.kind === 'course' ? 2 : isMatch ? 1 : 0 })
    }
    candidates.sort((a, b) => b.rank - a.rank || b.n.r - a.n.r)

    const placed = []
    const gap = 2 / k
    for (const { n, isFocus, rank } of candidates) {
      const size = n.kind === 'course' ? 12 : 10.5
      ctx.font = `${n.kind === 'course' ? 700 : 500} ${size / k}px ${n.kind === 'course' ? 'Bricolage Grotesque, system-ui, sans-serif' : 'Manrope, system-ui, sans-serif'}`
      const label = truncate(n.label, n.kind === 'course' ? 26 : 22)
      const halfW = ctx.measureText(label).width / 2
      const top = n.y + n.r + 5 / k
      const box = { x0: n.x - halfW, x1: n.x + halfW, y0: top, y1: top + size / k }
      const colide = placed.some((p) =>
        !(box.x1 + gap < p.x0 || box.x0 - gap > p.x1 || box.y1 + gap < p.y0 || box.y0 - gap > p.y1))
      if (colide && rank < 3) continue // o nó em foco nunca perde o nome
      placed.push(box)

      ctx.fillStyle = n.kind === 'course' || isFocus ? pal.text : pal.secondary
      ctx.globalAlpha = isFocus ? 1 : 0.82
      // halo do texto para ler por cima das arestas
      ctx.lineWidth = 3 / k
      ctx.strokeStyle = pal.bg
      ctx.strokeText(label, n.x, top)
      ctx.fillText(label, n.x, top)
    }
    ctx.globalAlpha = 1
    ctx.restore()
  }

  return (
    <div ref={wrapRef} className="graph-canvas-wrap">
      <canvas ref={canvasRef} className="graph-canvas" style={{ cursor: 'grab', touchAction: 'none' }} />
      {hoverLabel && (
        <div
          className="graph-tip"
          style={{ left: hoverLabel.x + 14, top: hoverLabel.y + 14 }}
        >
          <span className="t-bodyEmphasis" style={{ display: 'block' }}>{truncate(hoverLabel.label, 44)}</span>
          <MetaLabel>{hoverLabel.kind === 'course' ? 'CURSO' : hoverLabel.kind === 'tag' ? 'TAG' : 'NOTA'} · {hoverLabel.degree} CONEXÕES</MetaLabel>
        </div>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Painel do nó selecionado                                            */
/* ------------------------------------------------------------------ */

function NodePanel({ node, graph, neighbors, courseById, onClose, onOpen, onFocus }) {
  const byId = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph.nodes])
  const near = [...(neighbors.get(node.id) || [])]
    .map((id) => byId.get(id))
    .filter(Boolean)
    .sort((a, b) => (b.degree || 0) - (a.degree || 0))
    .slice(0, 8)

  const course = node.kind === 'note' && node.courseId ? courseById.get(node.courseId) : null

  return (
    <div className="graph-panel card">
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 'var(--space-sm)' }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <MetaLabel>{node.kind === 'course' ? 'CURSO' : node.kind === 'tag' ? 'TAG' : course ? course.name : 'NOTA'}</MetaLabel>
          <div className="t-cardTitle clamp-2" style={{ marginTop: 4 }}>{node.label}</div>
        </div>
        <PressableScale onClick={onClose} aria-label="Fechar" className="graph-btn">×</PressableScale>
      </div>

      <div style={{ display: 'flex', gap: 'var(--space-md)', margin: 'var(--space-sm) 0' }}>
        <Stat label="Conexões" value={node.degree} />
        {node.kind === 'note' && <Stat label="Palavras" value={node.words} />}
        {node.kind === 'note' && node.updated_at && <Stat label="Editada" value={relativeFromNow(node.updated_at)} />}
      </div>

      {node.kind === 'note' && node.tags?.length > 0 && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 'var(--space-sm)' }}>
          {node.tags.slice(0, 5).map((t) => (
            <span key={t} className="tag-pill">{t}</span>
          ))}
        </div>
      )}

      {near.length > 0 && (
        <>
          <MetaLabel>Conectada a</MetaLabel>
          <div className="graph-panel-list">
            {near.map((n) => {
              // Marca a conexão que atravessa disciplinas — é o achado do grafo.
              const other = n.kind === 'note' && n.courseId && node.courseId && n.courseId !== node.courseId
                ? courseById.get(n.courseId)
                : null
              return (
                <PressableScale as="div" key={n.id} onClick={() => onFocus(n.id)} className="graph-panel-item">
                  <span className="dot-kind" data-kind={n.kind} />
                  <span className="t-label clamp-1" style={{ flex: 1, minWidth: 0 }}>{n.label}</span>
                  {other && <span className="badge" title="Outro curso">{other.name}</span>}
                </PressableScale>
              )
            })}
          </div>
        </>
      )}

      {node.kind !== 'tag' && (
        <PressableScale onClick={() => onOpen(node)} className="btn btn-primary btn-block" style={{ marginTop: 'var(--space-sm)' }}>
          {node.kind === 'course' ? 'Abrir curso' : 'Abrir nota'}
        </PressableScale>
      )}
    </div>
  )
}

function Stat({ label, value }) {
  return (
    <div style={{ minWidth: 0 }}>
      <div className="t-bodyEmphasis" style={{ fontVariantNumeric: 'tabular-nums' }}>{value}</div>
      <MetaLabel micro>{label}</MetaLabel>
    </div>
  )
}

function Toggle({ on, onClick, children }) {
  return (
    <PressableScale onClick={onClick} className="graph-toggle" data-on={on || undefined}>
      <span className="graph-toggle-box">{on ? '✓' : ''}</span>
      <span className="t-microLabel uppercase">{children}</span>
    </PressableScale>
  )
}

function SearchIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <circle cx="11" cy="11" r="7" /><path d="M20 20l-3.6-3.6" />
    </svg>
  )
}

/* ---------- helpers de canvas ---------- */

function truncate(s, max) {
  const t = String(s || '')
  return t.length > max ? t.slice(0, max - 1) + '…' : t
}

/**
 * Tema claro ou escuro, lido da COR resolvida do fundo — não de `data-theme`,
 * que fica vazio no modo "auto" e diria "claro" num sistema no escuro.
 */
function isDarkColor(css) {
  const s = String(css || '').trim()
  let r = 250, g = 250, b = 249
  const hex = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)
  if (hex) {
    const h = hex[1].length === 3 ? hex[1].replace(/./g, (c) => c + c) : hex[1]
    r = parseInt(h.slice(0, 2), 16); g = parseInt(h.slice(2, 4), 16); b = parseInt(h.slice(4, 6), 16)
  } else {
    const rgb = s.match(/(\d+)[,\s]+(\d+)[,\s]+(\d+)/)
    if (rgb) { r = +rgb[1]; g = +rgb[2]; b = +rgb[3] }
  }
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 < 0.5
}

/**
 * Desenha a FORMA da categoria (mesmas do CategoryGlyph) no canvas — é assim que
 * cursos se distinguem entre si, sem introduzir cor nova.
 */
function traceShape(ctx, shape, x, y, r) {
  switch (shape) {
    case 'square': {
      const s = r * 0.92
      const rad = Math.max(2, r * 0.24)
      ctx.moveTo(x - s + rad, y - s)
      ctx.arcTo(x + s, y - s, x + s, y + s, rad)
      ctx.arcTo(x + s, y + s, x - s, y + s, rad)
      ctx.arcTo(x - s, y + s, x - s, y - s, rad)
      ctx.arcTo(x - s, y - s, x + s, y - s, rad)
      ctx.closePath()
      break
    }
    case 'triangle':
      ctx.moveTo(x, y - r * 1.12)
      ctx.lineTo(x + r, y + r * 0.72)
      ctx.lineTo(x - r, y + r * 0.72)
      ctx.closePath()
      break
    case 'diamond':
      ctx.moveTo(x, y - r * 1.15)
      ctx.lineTo(x + r * 1.15, y)
      ctx.lineTo(x, y + r * 1.15)
      ctx.lineTo(x - r * 1.15, y)
      ctx.closePath()
      break
    case 'star': {
      const spikes = 5
      const outer = r * 1.18
      const inner = r * 0.52
      for (let i = 0; i < spikes * 2; i++) {
        const rad = i % 2 === 0 ? outer : inner
        const a = (Math.PI / spikes) * i - Math.PI / 2
        const px = x + Math.cos(a) * rad
        const py = y + Math.sin(a) * rad
        i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)
      }
      ctx.closePath()
      break
    }
    case 'leaf':
      ctx.moveTo(x - r, y + r)
      ctx.quadraticCurveTo(x - r, y - r, x + r, y - r)
      ctx.quadraticCurveTo(x + r, y + r, x - r, y + r)
      ctx.closePath()
      break
    case 'bag': {
      const s = r * 0.9
      ctx.moveTo(x - s, y - s * 0.4)
      ctx.lineTo(x + s, y - s * 0.4)
      ctx.lineTo(x + s * 0.78, y + s)
      ctx.lineTo(x - s * 0.78, y + s)
      ctx.closePath()
      break
    }
    case 'circle':
    case 'dot':
    default:
      ctx.arc(x, y, r, 0, Math.PI * 2)
  }
}
