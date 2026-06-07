# Atlas Estudos

PWA local-first de captura de aulas, enriquecimento por IA, exportação pro Notion,
metas por curso, sessões de estudo e gamificação. Implementa a especificação
`ESPEC_Atlas_Estudos.md` com a identidade visual **Atlas v2 (sóbrio)**.

> Uso pessoal e single-user. Sem cold start, free tier (Cloudflare Pages + Workers + D1).

## Stack

| Camada | Tecnologia |
|---|---|
| Frontend | React + Vite, PWA (`vite-plugin-pwa`) |
| Local DB | IndexedDB via Dexie (local-first, offline) |
| Backend | Cloudflare Worker (API + proxy seguro) |
| Banco | Cloudflare D1 (SQLite no edge) |
| IA | Gemini (`gemini-2.5-flash-lite`) **via Worker** |
| Export | API do Notion **via Worker** |

**Segurança:** as chaves do Gemini e do Notion ficam como **Worker Secrets** e nunca
trafegam para o cliente. Não há campo de chave de API no app nem `/api/settings/keys`.

## Estrutura

```
src/                 # PWA React
  styles/tokens.css  # identidade Atlas v2 (cores, tipografia, spacing, raios, sombras)
  db/                # Dexie (espelha o schema D1) + repositório local-first
  lib/               # tempo (semana ISO, America/Sao_Paulo) + gamificação (XP/streak/badges)
  api/client.js      # cliente do Worker + outbox (sync ao reconectar)
  components/        # Screen, PressableScale, MetaLabel, CategoryGlyph, FAB, TabBar, ProgressRing…
  screens/           # Dashboard, Cursos, Sessão, Notas, Configurações
worker/              # Cloudflare Worker
  src/index.ts       # roteador (endpoints §5)
  src/ai.ts          # proxy Gemini (chunking >15k, prompt, marcadores de imagem)
  src/notion.ts      # parser Markdown→blocos (porte de notion_service.py)
  schema.sql         # schema canônico D1
  wrangler.toml
scripts/migrate-notes.mjs  # migração do notes_history.json (§9)
```

## Rodar localmente

```bash
npm install

# 1) Worker + D1 (terminal A)
npx wrangler d1 create atlas-estudos --config worker/wrangler.toml  # cole o database_id em worker/wrangler.toml
npm run db:init                               # cria as tabelas
cp worker/.dev.vars.example worker/.dev.vars  # preencha GEMINI_API_KEY e NOTION_API_KEY
npm run worker:dev                            # Worker em http://127.0.0.1:8787

# 2) PWA (terminal B) — o Vite faz proxy de /api/* para o Worker
npm run dev                                   # http://localhost:5173
```

> Sem configurar o Worker, o app ainda **abre, funciona offline e guarda tudo localmente**
> (Dexie). IA e Notion exigem o Worker com os secrets.

## Deploy (free tier)

```bash
npx.cmd wrangler secret put GEMINI_API_KEY --config worker/wrangler.toml
npx.cmd wrangler secret put NOTION_API_KEY --config worker/wrangler.toml
npm.cmd run worker:deploy                          # Worker
npm.cmd run build                                  # PWA → dist/ (publique no Cloudflare Pages)
```

## Migração do sistema antigo (§9)

```bash
node scripts/migrate-notes.mjs ../Old/data/notes_history.json ../Old/data/settings.json
npx wrangler d1 execute atlas-estudos --file=scripts/migration.sql
```

Só `auto_save_interval` é migrado das configurações. As chaves de API **não** migram —
viram Worker Secrets. ⚠️ As chaves do `Old/data/settings.json` estão em texto claro;
**rotacione-as** (Google AI Studio e Notion) antes de reutilizar.

## Identidade visual (Atlas v2 · sóbrio)

Preto e branco nos dois modos. O degradê de marca `musgo→anil`
(`linear-gradient(135deg,#5a7d4a,#3a5fbf)`) aparece só em: ponto da logo, chip ativo,
barra do tab ativo, FAB e momentos especiais (ícone, anel de progresso, badge de
conquista). Tipografia: Bricolage Grotesque (display), Manrope (texto), JetBrains Mono (meta).
Categorias por **forma** (não cor): square, circle, triangle, leaf, diamond, bag, star, dot.
