/**
 * Registro dos apps do hub.
 *
 * O Atlas deixou de ser um app e virou uma casa com dois cômodos. Este arquivo
 * é a única lista deles: o hub, o seletor da trilha lateral e o roteamento em
 * `App.jsx` leem daqui, para acrescentar um terceiro app ser mexer num lugar só.
 */

export const APPS = [
  {
    id: 'estudos',
    name: 'Estudos',
    tagline: 'Aulas, notas, revisão e metas',
    description:
      'Captura de aula, enriquecimento por IA, export pro Notion, sessões cronometradas, agenda de provas, revisão espaçada e o grafo de conhecimento.',
    shape: 'square'
  },
  {
    id: 'lugares',
    name: 'Lugares',
    tagline: 'Restaurantes, cafés e visitas',
    description:
      'Cada lugar com suas visitas, notas e fotos. Mapa, listas temáticas, sorteio de "aonde ir", estatísticas do ano e conquistas.',
    shape: 'circle'
  }
]

export const appById = (id) => APPS.find((a) => a.id === id) || APPS[0]
