# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

Atlas Estudos — PWA local-first single-user de captura de aulas, enriquecimento por IA (Gemini), exportação Notion, metas/sessões/gamificação. Stack: React + Vite + Dexie no cliente; Cloudflare Worker + D1 no servidor. Toda comunicação com o Worker é em `pt-BR`; UI e mensagens de erro idem.

## Comandos

```bash
npm install
npm run dev              # Vite em :5173, faz proxy de /api/* → 127.0.0.1:8787
npm run worker:dev       # Worker (wrangler dev) em :8787 — usa worker/.dev.vars
npm run build            # PWA → dist/  (Worker serve dist/ via [assets] em produção)
npm run worker:deploy    # deploy do Worker
npm run db:init          # aplica worker/schema.sql no D1 local
npm run db:init:remote   # aplica no D1 remoto
npm run db:migrate       # aplica worker/migrations/0001_course_fields.sql (D1 local)
npm run db:migrate:remote# idem no D1 remoto — rode UMA vez por banco já existente
npm run db:migrate2      # aplica worker/migrations/0002_tasks.sql (tabela tasks) — D1 local
npm run db:migrate2:remote# idem no D1 remoto — idempotente (CREATE TABLE IF NOT EXISTS)
```

Migrações: `worker/schema.sql` só cria tabelas novas (`CREATE TABLE IF NOT EXISTS`), não altera tabelas existentes. Para bancos já criados, rode os arquivos de `worker/migrations/` (ex.: `0001` campos extra de curso; `0002` tabela `tasks`/Agenda — idempotente). Em banco novo, `db:init` já traz tudo.

Não há suíte de testes nem linter configurados. Dev workflow: dois terminais (Worker + Vite). Sem o Worker o app abre, funciona offline e grava local (Dexie); IA e Notion exigem o Worker com as chaves como secrets (ou `worker/.dev.vars` em dev). A IA tem dois provedores selecionáveis pela UI (toggle em Configurações → setting `ai_provider`): **Gemini** (`GEMINI_API_KEY`) e **Claude/Anthropic** (`ANTHROPIC_API_KEY`, modelo default `claude-haiku-4-5`). O cliente envia só a escolha (`provider`) no corpo da requisição; nunca a chave. Notion usa `NOTION_API_KEY`.

Migração de dados antigos (notes_history.json):
```bash
node scripts/migrate-notes.mjs <notes_history.json> <settings.json>
npx wrangler d1 execute atlas-estudos --file=scripts/migration.sql
```

## Arquitetura

**Local-first com sync last-write-wins por `updated_at`.** O D1 é a fonte canônica; o Dexie espelha o mesmo schema (`src/db/db.js` ↔ `worker/schema.sql`) com as MESMAS chaves para que merge seja trivial.

Fluxo de escrita: UI → `src/db/repo.js` grava em Dexie (instantâneo, offline) → `enqueue()` no `outbox` (Dexie) → `flushOutbox()` reenvia POSTs ao Worker quando online. A UI nunca bloqueia esperando rede.

Fluxo de leitura/sync (`pullFromServer` em `src/db/repo.js`): no boot, ao reconectar, e em `visibilitychange`, primeiro empurra o outbox, depois baixa courses/goals/notes/sessions e funde por `updated_at`. **Regra crítica:** uma `study_session` local em `running`/`paused` nunca é sobrescrita pela versão do servidor (cronômetro em andamento prevalece).

**Segurança das chaves de API (não-negociável):** as chaves Gemini, Anthropic (Claude) e Notion são **Worker Secrets**. Nunca aceitar campo de API key na UI, nunca expor endpoint `/api/settings/keys`, nunca colocar a chave em request do cliente. O cliente só conhece `/api/ai/enrich` e `/api/notion/*` (e manda no máximo `provider`, que é só a escolha do modelo, não uma chave); tudo é proxiado.

**Acesso à API (gate de token):** o Worker tem um portão opcional. Se o segredo `APP_ACCESS_TOKEN` estiver configurado (`wrangler secret put APP_ACCESS_TOKEN`), todo `/api/*` exige `Authorization: Bearer <token>` (ou cookie `atlas_token`). O cliente guarda esse token em `localStorage` (`atlas_token`, via `getAppToken/setAppToken` em `src/api/client.js`, configurável em Configurações). **Isto NÃO viola a regra acima:** é um token de acesso ao *próprio* app, não uma chave de terceiros. Sem o segredo, a API fica aberta (dev). Em produção, defina também `APP_ORIGIN` (trava CORS) e `AI_RATE_LIMIT` (rate limit do proxy de IA). O proxy de IA tem teto de entrada (`MAX_ENRICH_CHARS`) e os erros são sanitizados (detalhe vai ao log do Worker, não ao cliente).

### Camadas

- `src/api/client.js` — cliente do Worker + outbox. Apenas chamadas que **exigem** servidor (IA, Notion, stats agregados) e a sincronização. Mapa `OUTBOX_ROUTES` traduz `entity:op` → rota.
- `src/db/db.js` — schema Dexie (espelha D1) + `ensureGamification` (linha única id=1) + helpers de settings.
- `src/db/repo.js` — repositório local-first: toda mutação passa por aqui (grava local, enfileira, dispara `recomputeGamification`).
- `src/lib/gamification.js` — regras de XP (1 XP/min focado), streak (≥1 sessão completa por dia), conquistas. Computada no cliente sobre Dexie; o Worker tem `/stats` que recomputa equivalente sobre D1.
- `src/lib/time.js` — semana ISO em `America/Sao_Paulo` (segunda=início). Use sempre estes helpers para janelas semanais; o Worker faz uma aproximação UTC-3 inline em `computeStats`.
- `src/lib/tasks.js` — tarefas (datas-limite de provas/trabalhos). Enums `TASK_KINDS`/`TASK_PRIORITIES` (pt-BR); `dueBucket`/`dueMetaLabel`/`compareTasks` operam em **chaves de dia** `'YYYY-MM-DD'` (o `due_date` é o dia local de SP, sem hora) reusando `localDayKey`/`dayDiff` de `time.js`; `splitReminders`/`reminderMessage` alimentam o lembrete in-app. Tela `src/screens/Calendar.jsx` (aba "Agenda", `MonthCalendar.jsx` + lista agrupada Atrasadas/Hoje/Próximos 5 dias/Depois/Sem data) e `src/screens/TaskForm.jsx`. Tarefas seguem o mesmo local-first das notas (Dexie `tasks` v3 ↔ D1 `tasks`, outbox `task:upsert`, hard-delete via tombstone `{id,_deleted}`); `course_id` é opcional. CourseDetail tem seção "Tarefas" do curso.
- `src/state/store.jsx` — estado global leve (sem Redux/Zustand): abas, overlays, tema, fila de celebrações, bootstrap. Telas via mapa `SCREENS` em `App.jsx` (não há router). **Lembrete in-app de tarefas:** `runTaskReminders` dispara um toast (via `notify`) ao abrir/voltar o foco quando há tarefas atrasadas ou vencendo em ≤5 dias, deduplicado por dia pelo setting `last_task_reminder` (sem notificação de SO/push — só in-app).
- `worker/src/index.ts` — roteador único `fetch()`. Path não-`/api` cai em `env.ASSETS.fetch(req)` (SPA fallback). Helpers `upsertCourse/Goal/Note/Session/Task` aplicam last-write-wins via `ON CONFLICT DO UPDATE … WHERE excluded.updated_at >= notes.updated_at`.
- `worker/src/ai.ts` — proxy de IA com dois provedores (`callGemini` / `callClaude`, despachados por `callModel(env, system, user, provider)`; `resolveProvider` cai em `env.AI_PROVIDER` e por fim `'gemini'`). Cada função pública (`enrichText`/`generateTags`/`generateTitle`/`summarizeWeek`) recebe `provider` e checa a chave do provedor escolhido. **Chunking obrigatório >15k chars** (parágrafos `\n\n`; se um parágrafo estoura, frases `(?<=[.!?])\s+`) — herdado do limite do Gemini; com Claude o contexto é maior, mas o chunking é inofensivo. Defaults: Gemini `gemini-2.5-flash-lite` (NÃO 2.0); Claude `claude-haiku-4-5`. Anthropic exige `max_tokens` (8192) e aceita `temperature` no Haiku. Marcadores `___IMAGE_MARKER_X___` devem ser preservados intactos pelo prompt.
- `worker/src/notion.ts` — porte do `notion_service.py` antigo: parser Markdown→blocos do Notion.

### Identidade visual Atlas v2 (sóbrio)

Preto e branco nos dois modos (`src/styles/tokens.css`). O degradê de marca `linear-gradient(135deg,#5a7d4a,#3a5fbf)` (musgo→anil) só aparece em: ponto da logo, chip ativo, tab ativo, FAB e "momentos especiais" (ícone, anel de progresso, badge de conquista desbloqueada). Categorias de curso distinguem-se por **forma** (`CategoryGlyph.jsx`: square/circle/triangle/leaf/diamond/bag/star/dot), nunca por cor. Fontes: Bricolage Grotesque (display), Manrope (texto), JetBrains Mono (meta).

### Convenções importantes

- IDs são `crypto.randomUUID()` (cliente e Worker geram; outbox sincroniza).
- Datas sempre ISO 8601 em UTC (`new Date().toISOString()`).
- Settings em D1/Dexie guardam SÓ preferências não sensíveis (ex.: `auto_save_interval`, `theme`). Nunca chaves de API.
- `gamification` é singleton (id=1). `achievements` são append-only por slug.
- Soft-delete em courses (`archived=1`); hard-delete em goals/notes.
- Worker e D1 vivem no mesmo domínio em produção (Worker serve `dist/` via `[assets]` com SPA fallback). Em dev, Vite faz proxy `/api/*` → `127.0.0.1:8787`.
- PWA: app shell cache-first; `/api/*` network-first com timeout de 6s (offline cai para Dexie + outbox).
