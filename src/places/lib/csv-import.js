/**
 * Importação de planilha de lugares — porte de `utils/csvImport.ts`.
 *
 * É a porta de entrada real do app: a lista de lugares nasceu numa planilha,
 * com colunas em pt-BR ("Qtd Visitas", "Data Primeira Visita", "Poa em Dobro").
 * Por isso o parser aceita `,`/`;`/tab, cabeçalho sem acento e em qualquer
 * caixa, e datas em `dd/mm/aaaa`, `mm/aaaa` ou só o ano — planilha de gente
 * real não vem normalizada.
 *
 * A saída já são LINHAS DO BANCO (place + visits), não o objeto aninhado do app
 * nativo: quem chama grava direto.
 */

import { CATEGORY_LABELS } from './categories.js'

const strip = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')

function parseCsvLine(line, delimiter) {
  const out = []
  let buf = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') { buf += '"'; i++ }
      else if (ch === '"') inQuotes = false
      else buf += ch
    } else {
      if (ch === '"') inQuotes = true
      else if (ch === delimiter) { out.push(buf); buf = '' }
      else buf += ch
    }
  }
  out.push(buf)
  return out.map((s) => s.trim())
}

function detectDelimiter(headerLine) {
  const counts = [',', ';', '\t'].map((d) => ({
    d,
    n: (headerLine.match(new RegExp(d === '\t' ? '\\t' : d, 'g')) || []).length
  }))
  counts.sort((a, b) => b.n - a.n)
  return counts[0].n > 0 ? counts[0].d : ','
}

const normalizeHeader = (h) => strip(h).replace(/[^a-z0-9]+/g, ' ').trim()

const HEADER_MAP = {
  'nome': 'name',
  'endereco': 'address',
  'endereco completo': 'address',
  'tipo': 'category',
  'categoria': 'category',
  'nota': 'rating',
  'rating': 'rating',
  'qtd visitas': 'visitCount',
  'quantidade visitas': 'visitCount',
  'visitas': 'visitCount',
  'data primeira visita': 'firstVisit',
  'primeira visita': 'firstVisit',
  'data ultima visita': 'lastVisit',
  'ultima visita': 'lastVisit',
  'com quem': 'companion',
  'companion': 'companion',
  'poa em dobro': 'poaEmDobro',
  'lugar fechou': 'closed',
  'fechou': 'closed'
}

/** Casa o texto da planilha com uma categoria: rótulo exato primeiro, depois palavra-chave. */
function mapCategory(value) {
  const raw = String(value || '').trim()
  if (!raw) return 'other'
  const norm = strip(raw)
  for (const [id, label] of Object.entries(CATEGORY_LABELS)) {
    if (norm === strip(label) || norm === id) return id
  }
  if (/restaurante|comida|pizza|hamb/i.test(raw)) return 'restaurant'
  if (/cafe|cafeteria|coffee/i.test(raw)) return 'cafe'
  if (/bar|pub|cerveja/i.test(raw)) return 'bar'
  if (/parque|natureza/i.test(raw)) return 'park'
  if (/loja|shopping|mercado/i.test(raw)) return 'shop'
  if (/hotel|pousada/i.test(raw)) return 'hotel'
  if (/atrac|atra|museu|turismo|teatro/i.test(raw)) return 'attraction'
  return 'other'
}

function mapCompanion(value) {
  const norm = strip(value)
  if (!norm) return null
  if (/sozinh|alone|^so$/.test(norm)) return 'alone'
  if (/famil|family/.test(norm)) return 'family'
  if (/amig|friend/.test(norm)) return 'friends'
  if (/namor|esposa|marido|partner|companheir/.test(norm)) return 'partner'
  return null
}

const parseBoolean = (value) =>
  ['sim', 'yes', 'true', '1', 'x', 'fechou', 'fechado'].includes(strip(value).trim())

/** Aceita ISO, dd/mm/aaaa, mm/aaaa e aaaa. Mês sem dia cai no dia 15; ano sem mês, em 15/jun. */
function parseDate(value) {
  const v = String(value || '').trim()
  if (!v) return null
  if (/^\d{4}-\d{2}-\d{2}/.test(v)) {
    const d = new Date(v)
    if (!isNaN(d.getTime())) return d.toISOString()
  }
  const br = v.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})$/)
  if (br) {
    let [, dd, mm, yyyy] = br
    if (yyyy.length === 2) yyyy = '20' + yyyy
    const d = new Date(Number(yyyy), Number(mm) - 1, Number(dd))
    if (!isNaN(d.getTime())) return d.toISOString()
  }
  const my = v.match(/^(\d{1,2})[/\-.](\d{4})$/)
  if (my) {
    const d = new Date(Number(my[2]), Number(my[1]) - 1, 15)
    if (!isNaN(d.getTime())) return d.toISOString()
  }
  if (/^\d{4}$/.test(v)) return new Date(Number(v), 5, 15).toISOString()
  const fallback = new Date(v)
  return isNaN(fallback.getTime()) ? null : fallback.toISOString()
}

function parseRating(value) {
  const cleaned = String(value || '').replace(',', '.').replace(/[^0-9.]/g, '')
  const n = parseFloat(cleaned)
  if (isNaN(n)) return 0
  return Math.max(0, Math.min(5, Math.round(n * 10) / 10))
}

function parseInteger(value) {
  const n = parseInt(String(value || '').replace(/[^0-9-]/g, ''), 10)
  return isNaN(n) ? 0 : Math.max(0, n)
}

export function parseCsv(text) {
  const errors = []
  const rows = []
  const cleaned = String(text || '').replace(/^﻿/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const lines = cleaned.split('\n').filter((l) => l.length > 0)
  if (!lines.length) return { rows, errors, headers: [] }

  const delimiter = detectDelimiter(lines[0])
  const headers = parseCsvLine(lines[0], delimiter)
  const keyByIndex = headers.map((h) => HEADER_MAP[normalizeHeader(h)] || '')

  for (let i = 1; i < lines.length; i++) {
    const cells = parseCsvLine(lines[i], delimiter)
    const get = (key) => {
      const idx = keyByIndex.indexOf(key)
      return idx === -1 ? '' : (cells[idx] ?? '')
    }
    const name = get('name').trim()
    if (!name) {
      errors.push({ line: i + 1, message: 'Linha sem nome — ignorada' })
      continue
    }
    rows.push({
      name,
      address: get('address').trim(),
      category: mapCategory(get('category')),
      rating: parseRating(get('rating')),
      visitCount: parseInteger(get('visitCount')),
      firstVisit: parseDate(get('firstVisit')),
      lastVisit: parseDate(get('lastVisit')),
      companion: mapCompanion(get('companion')),
      poaEmDobro: parseBoolean(get('poaEmDobro')),
      closed: parseBoolean(get('closed'))
    })
  }
  return { rows, errors, headers }
}

/**
 * Começo do histórico quando a planilha não traz data nenhuma.
 * Exportado porque o reparo das importações antigas usa a MESMA janela — duas
 * definições de "quando esse acervo começou" seria uma delas errada.
 */
export const HISTORY_START = '2020-01-01T12:00:00.000Z'

/** Um instante sorteado dentro de [min, max]. */
const between = (min, max) => min + Math.random() * Math.max(0, max - min)

/**
 * A planilha diz "5 visitas entre março/23 e setembro/25", não as cinco datas.
 * Primeira e última são respeitadas ao pé da letra; as do meio são sorteadas
 * dentro do intervalo e ordenadas — é uma reconstrução declaradamente
 * aproximada, mas põe o histórico no calendário e no ritmo mensal, que é para
 * o que ele serve.
 *
 * SEM data nenhuma, as visitas são espalhadas entre 01/01/2020 e hoje. Antes
 * elas caíam todas no mesmo instante — o dia da importação —, e o resultado era
 * um acervo inteiro empilhado numa única barra do gráfico de ritmo, com um
 * "você foi a 180 lugares hoje" que não é aproximação, é ruído. Espalhar também
 * é chute, mas é um chute com a forma certa: um histórico, e não um pico.
 */
function generateVisitDates(count, firstISO, lastISO) {
  if (count <= 0) return []
  const now = Date.now()
  if (!firstISO && !lastISO) {
    const start = new Date(HISTORY_START).getTime()
    return Array.from({ length: count }, () => between(start, now))
      .sort((a, b) => a - b)
      .map((t) => new Date(t).toISOString())
  }
  const min = Math.min(new Date(firstISO || lastISO).getTime(), new Date(lastISO || firstISO).getTime())
  const max = Math.max(new Date(firstISO || lastISO).getTime(), new Date(lastISO || firstISO).getTime())
  if (count === 1) return [new Date(min).toISOString()]
  if (count === 2) return [new Date(min).toISOString(), new Date(max).toISOString()]
  const middle = []
  for (let i = 0; i < count - 2; i++) middle.push(between(min, max))
  return [min, ...middle, max].sort((a, b) => a - b).map((t) => new Date(t).toISOString())
}

/**
 * Linhas da planilha → `{ place, visits }` prontos para gravar.
 * `newId` é injetado (o repositório usa `crypto.randomUUID`), para esta função
 * continuar pura e testável.
 */
export function rowsToPlaces(rows, newId) {
  const now = new Date().toISOString()
  return rows.map((row) => {
    const placeId = newId()
    const visits = generateVisitDates(row.visitCount, row.firstVisit, row.lastVisit).map((date) => ({
      id: newId(),
      place_id: placeId,
      date,
      rating: row.rating > 0 ? row.rating : 0,
      comment: '',
      companion: row.companion,
      poa_em_dobro: row.poaEmDobro ? 1 : 0,
      created_at: now,
      updated_at: now
    }))
    return {
      place: {
        id: placeId,
        name: row.name,
        category: row.category,
        address: row.address,
        lat: null,
        lng: null,
        notes: '',
        rating: row.rating,
        tags: '[]',
        is_favorite: 0,
        status: row.visitCount > 0 ? 'visited' : 'wishlist',
        cover_photo_id: null,
        is_permanently_closed: row.closed ? 1 : 0,
        closed_at: row.closed ? now : null,
        created_at: now,
        updated_at: now
      },
      visits
    }
  })
}
