/**
 * Migração única do sistema antigo (ESPEC §9).
 * - data/notes_history.json → tabela `notes` (timestamp→created_at/updated_at).
 * - settings.json: migra SÓ `auto_save_interval`. As chaves de API NÃO migram —
 *   viram Worker Secrets (`wrangler secret put ...`).
 *
 * Uso:
 *   node scripts/migrate-notes.mjs ../Old/data/notes_history.json ../Old/data/settings.json
 *   wrangler d1 execute atlas-estudos --file=scripts/migration.sql
 */
import { readFileSync, writeFileSync } from 'node:fs'

const [notesPath, settingsPath] = process.argv.slice(2)
if (!notesPath) {
  console.error('uso: node scripts/migrate-notes.mjs <notes_history.json> [settings.json]')
  process.exit(1)
}

const esc = (s) => `'${String(s ?? '').replace(/'/g, "''")}'`
const out = ['-- Migração gerada automaticamente (ESPEC §9). Revise antes de aplicar.', 'BEGIN TRANSACTION;']

const { history = [] } = JSON.parse(readFileSync(notesPath, 'utf8'))
for (const n of history) {
  const ts = (n.timestamp || new Date().toISOString()).replace(' ', 'T')
  const tags = Array.isArray(n.tags) ? JSON.stringify(n.tags) : (n.tags || '[]')
  out.push(
    `INSERT OR IGNORE INTO notes (id,course_id,title,original_text,enriched_text,tags,created_at,updated_at) VALUES (` +
    `${esc(n.id)}, NULL, ${esc(n.title || 'Sem título')}, ${esc(n.original_text || '')}, ` +
    `${n.enriched_text ? esc(n.enriched_text) : 'NULL'}, ${esc(tags)}, ${esc(ts)}, ${esc(ts)});`
  )
}
console.log(`Notas migradas: ${history.length}`)

if (settingsPath) {
  try {
    const s = JSON.parse(readFileSync(settingsPath, 'utf8'))
    if (s.auto_save_interval != null) {
      out.push(`INSERT OR REPLACE INTO settings (key,value) VALUES ('auto_save_interval', ${esc(s.auto_save_interval)});`)
      console.log('auto_save_interval migrado.')
    }
    if (s.google_api_key || s.notion_api_key) {
      console.warn('\n⚠️  settings.json contém chaves de API em claro. NÃO foram migradas (viram Worker Secrets).')
      console.warn('   Como ficaram expostas, ROTACIONE essas chaves no Google AI Studio e no Notion antes de usar.')
    }
  } catch (e) { console.warn('settings.json ignorado:', e.message) }
}

out.push('COMMIT;')
writeFileSync('scripts/migration.sql', out.join('\n') + '\n')
console.log('\nGerado: scripts/migration.sql → aplique com:')
console.log('  wrangler d1 execute atlas-estudos --file=scripts/migration.sql')
