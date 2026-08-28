/**
 * Simulação de forças mínima (sem d3) para a visão de grafo.
 *
 * Por que caseira: o app é local-first e leve — puxar d3-force só para desenhar
 * a constelação de notas dobraria o bundle. Para as ordens de grandeza deste app
 * (dezenas a poucas centenas de notas), a repulsão O(n²) com corte de distância
 * roda folgado a 60fps e ainda permite uma força extra que o d3 não tem pronta:
 * coesão por GRUPO (curso), que é o "agrupar logicamente" pedido.
 *
 * Forças por tick: repulsão entre nós · mola nas arestas · coesão do grupo ·
 * gravidade fraca ao centro. Tudo escalado por `alpha`, que decai até parar.
 */

const DEFAULTS = {
  charge: 2600,        // repulsão entre nós
  chargeMaxDist: 380,  // corte: além disso a repulsão é ignorada (O(n²) barato)
  center: 0.014,       // gravidade ao centro
  group: 0.055,        // coesão: puxa nós do mesmo curso ao centroide do grupo
  /**
   * Afastamento ENTRE grupos. A coesão sozinha junta cada curso, mas nada impedia
   * dois aglomerados de pousarem um sobre o outro no meio do palco — e aí o
   * agrupamento existe nos dados e não na tela. Empurra centroide contra centroide.
   */
  groupSeparation: 0.14,
  /**
   * Colisão: nenhum nó pode invadir o espaço do outro. É o que resolve o amontoado
   * do centro — sem ela, a repulsão inversa ao quadrado cede para molas fortes e as
   * bolinhas se sobrepõem justamente onde há mais informação.
   */
  collidePadding: 6,   // folga além dos dois raios (o rótulo precisa de ar)
  collideStrength: 0.5,
  velocityDecay: 0.42, // atrito (0 = sem atrito)
  alphaDecay: 0.017,
  alphaMin: 0.0015,
  maxVelocity: 26,
  // Peso relativo de cada tipo de elo. Agrupando por ASSUNTO, o elo com o curso
  // afrouxa e o elo por tag aperta — é o que faz notas de cursos diferentes
  // se juntarem pelo tema em vez de ficarem presas na própria disciplina.
  springScale: { course: 1, tag: 1, link: 1, similar: 1 }
}

/** Distância/força de mola por tipo de aresta (curso = elo curto e firme). */
const LINK_SPEC = {
  course: { distance: 74, strength: 0.10 },
  link: { distance: 58, strength: 0.14 },
  tag: { distance: 124, strength: 0.035 },
  similar: { distance: 158, strength: 0.024 } // parentesco por conteúdo: elo longo e frouxo
}

/**
 * Cria a simulação. `nodes` e `links` são os do `buildGraph`.
 * `previous` (opcional) é um Map id → {x,y} para preservar posições entre rebuilds.
 */
export function createSimulation(nodes, links, opts = {}) {
  const cfg = { ...DEFAULTS, ...opts }

  // Semeia posições: anel por grupo, para os cursos já nascerem separados.
  const groups = [...new Set(nodes.map((n) => n.group))]
  const groupAngle = new Map(groups.map((g, i) => [g, (i / Math.max(1, groups.length)) * Math.PI * 2]))
  const spread = 90 + groups.length * 26

  const sim = nodes.map((n, i) => {
    const prev = opts.previous?.get(n.id)
    const a = groupAngle.get(n.group) ?? 0
    const jitter = (i % 13) / 13
    return {
      ...n,
      x: prev?.x ?? Math.cos(a) * spread + Math.cos(i * 2.399) * (24 + jitter * 30),
      y: prev?.y ?? Math.sin(a) * spread + Math.sin(i * 2.399) * (24 + jitter * 30),
      vx: 0, vy: 0, fx: null, fy: null,
      r: radiusFor(n)
    }
  })

  const byId = new Map(sim.map((n) => [n.id, n]))
  const edges = []
  for (const l of links) {
    const s = byId.get(l.source)
    const t = byId.get(l.target)
    if (s && t) edges.push({ ...l, s, t, spec: LINK_SPEC[l.kind] || LINK_SPEC.tag })
  }

  // Índice de grupos para a força de coesão.
  const groupMembers = new Map()
  for (const n of sim) {
    if (!groupMembers.has(n.group)) groupMembers.set(n.group, [])
    groupMembers.get(n.group).push(n)
  }

  let alpha = 1

  function tick() {
    if (alpha < cfg.alphaMin) return alpha
    const maxDist2 = cfg.chargeMaxDist * cfg.chargeMaxDist

    // 1) repulsão (par a par, com corte)
    for (let i = 0; i < sim.length; i++) {
      const a = sim[i]
      for (let j = i + 1; j < sim.length; j++) {
        const b = sim[j]
        let dx = b.x - a.x
        let dy = b.y - a.y
        let d2 = dx * dx + dy * dy
        if (d2 > maxDist2) continue
        if (d2 < 1e-4) { // nós exatamente sobrepostos: desempata
          dx = (i % 7) - 3 + 0.5
          dy = (j % 7) - 3 + 0.5
          d2 = dx * dx + dy * dy
        }
        const d = Math.sqrt(d2)
        // nós maiores (hubs) empurram mais forte, para o rótulo caber ao redor
        const k = (cfg.charge * (1 + (a.r + b.r) / 14) * alpha) / d2
        const fx = (dx / d) * k
        const fy = (dy / d) * k
        a.vx -= fx; a.vy -= fy
        b.vx += fx; b.vy += fy

        // 1b) colisão — invasão de espaço se resolve na hora e NÃO é escalada por
        // alpha: a repulsão perde força conforme o layout esfria, e é exatamente
        // aí que os nós encostavam. Aqui a folga é garantida até o último tique.
        const minD = a.r + b.r + cfg.collidePadding
        if (d < minD) {
          const push = ((minD - d) / d) * cfg.collideStrength * 0.5
          a.vx -= dx * push; a.vy -= dy * push
          b.vx += dx * push; b.vy += dy * push
        }
      }
    }

    // 2) molas das arestas
    for (const e of edges) {
      const dx = e.t.x - e.s.x
      const dy = e.t.y - e.s.y
      const d = Math.hypot(dx, dy) || 0.001
      const w = e.kind === 'tag' ? Math.min(2.2, 0.5 + e.weight * 0.5)
        : e.kind === 'similar' ? Math.min(2, 0.6 + e.weight * 2.5)
          : 1
      const scale = cfg.springScale?.[e.kind] ?? 1
      // A distância de repouso cresce com o tamanho dos dois nós: um elo de 74px
      // entre dois hubs de raio 20 é 74px de CENTRO a centro — as bordas já se
      // tocavam, e a colisão passava a brigar com a mola.
      const rest = e.spec.distance + (e.s.r + e.t.r) * 0.9
      const f = ((d - rest) * e.spec.strength * w * scale * alpha) / d
      const fx = dx * f
      const fy = dy * f
      e.s.vx += fx; e.s.vy += fy
      e.t.vx -= fx; e.t.vy -= fy
    }

    // 3) coesão por grupo (curso) — o "agrupar logicamente"
    const centroids = []
    for (const [key, members] of groupMembers) {
      let cx = 0, cy = 0, rr = 0
      for (const n of members) { cx += n.x; cy += n.y; rr += n.r }
      cx /= members.length; cy /= members.length
      // Raio aparente do aglomerado: quantos nós, de que tamanho. É o que define
      // a distância mínima entre dois grupos no passo seguinte.
      const radius = 26 + Math.sqrt(members.length) * (10 + (rr / members.length))
      centroids.push({ key, members, cx, cy, radius })
      if (cfg.group > 0 && members.length > 1) {
        for (const n of members) {
          n.vx += (cx - n.x) * cfg.group * alpha
          n.vy += (cy - n.y) * cfg.group * alpha
        }
      }
    }

    // 3b) separação ENTRE grupos: aglomerado não pousa em cima de aglomerado.
    if (cfg.groupSeparation > 0 && centroids.length > 1) {
      for (let i = 0; i < centroids.length; i++) {
        for (let j = i + 1; j < centroids.length; j++) {
          const a = centroids[i]
          const b = centroids[j]
          const dx = b.cx - a.cx
          const dy = b.cy - a.cy
          const d = Math.hypot(dx, dy) || 0.001
          const want = a.radius + b.radius
          if (d >= want) continue
          const push = ((want - d) / d) * cfg.groupSeparation * alpha * 0.5
          const fx = dx * push
          const fy = dy * push
          for (const n of a.members) { n.vx -= fx; n.vy -= fy }
          for (const n of b.members) { n.vx += fx; n.vy += fy }
        }
      }
    }

    // 4) gravidade ao centro + integração
    for (const n of sim) {
      n.vx -= n.x * cfg.center * alpha
      n.vy -= n.y * cfg.center * alpha

      if (n.fx != null) { n.x = n.fx; n.vx = 0 } else {
        n.vx = clamp(n.vx * (1 - cfg.velocityDecay), cfg.maxVelocity)
        n.x += n.vx
      }
      if (n.fy != null) { n.y = n.fy; n.vy = 0 } else {
        n.vy = clamp(n.vy * (1 - cfg.velocityDecay), cfg.maxVelocity)
        n.y += n.vy
      }
    }

    alpha += (0 - alpha) * cfg.alphaDecay
    return alpha
  }

  return {
    nodes: sim,
    edges,
    byId,
    tick,
    get alpha() { return alpha },
    /** Reaquece (ao arrastar um nó ou trocar de filtro) sem recomeçar o layout. */
    reheat(to = 0.45) { alpha = Math.max(alpha, to) },
    settled() { return alpha < cfg.alphaMin },
    positions() { return new Map(sim.map((n) => [n.id, { x: n.x, y: n.y }])) }
  }
}

function clamp(v, max) {
  return v > max ? max : v < -max ? -max : v
}

/**
 * Raio do nó. O tamanho passou a dizer DUAS coisas sobre a nota, não uma:
 * quanto ela pesa no acervo (tamanho do texto) e quanto ela conecta (grau).
 *
 * Antes só o grau contava, e uma aula longa recém-capturada — ainda sem tags,
 * ainda sem vizinhos — aparecia do mesmo tamanho de uma anotação de três linhas.
 * As duas parcelas têm teto próprio: sem isso um hub com 40 elos vira um planeta
 * e some com o resto do mapa.
 */
export function radiusFor(n) {
  if (n.kind === 'course') return 12 + Math.min(11, Math.sqrt(n.degree || 1) * 2.4)
  if (n.kind === 'tag') return 5 + Math.min(5, Math.sqrt(n.degree || 1))
  const corpo = Math.min(6, Math.sqrt(Math.max(0, n.words || 0) / 90) * 2.2)
  const elos = Math.min(5, Math.sqrt(n.degree || 0) * 1.5)
  return 4.5 + corpo + elos
}

/** Caixa que contém todos os nós (para "recentrar"/fit). */
export function bounds(nodes) {
  if (!nodes.length) return { minX: -100, minY: -100, maxX: 100, maxY: 100 }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const n of nodes) {
    minX = Math.min(minX, n.x - n.r); minY = Math.min(minY, n.y - n.r)
    maxX = Math.max(maxX, n.x + n.r); maxY = Math.max(maxY, n.y + n.r)
  }
  return { minX, minY, maxX, maxY }
}
