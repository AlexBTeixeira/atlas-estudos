# Melhorias aplicadas — Atlas Estudos

Identidade visual preservada (cores, fontes, degradê de marca e distinção por forma intactos).
Todas as mudanças reaproveitam tokens e primitivas existentes.

## 1. Gráfico de contribuições (estilo GitHub)
- `src/lib/contributions.js` — agrega sessões concluídas por dia (fuso SP), 5 níveis por minutos focados.
- `src/components/ContributionGraph.jsx` + CSS `.heat-*` em `global.css` — heatmap com intensidade por
  **valor da tinta** (`color-mix` sobre `--text`), nunca por matiz. Hoje recebe anel de marca. Rola na
  horizontal, resumo textual acessível, `title` por célula.
- Integrado no Dashboard (seção "Constância", 26 semanas).

## 2. Cadastro de curso enriquecido
- Novos campos: `institution`, `url`, `kind` (graduação/pós/MBA/…), `instructor`, `workload_hours`,
  `start_date`, `end_date`, `status`, `updated_at`.
- `src/lib/courses.js` — enums (tipos/situações) + labels + `normalizeUrl`.
- `src/screens/CourseForm.jsx` — formulário único (criar/editar) com seções, dentro de `Sheet` rolável.
- `Courses.jsx` usa o formulário e mostra "instituição · tipo" no card.
- `CourseDetail.jsx` — cabeçalho de metadados, link clicável, anel de progresso de carga horária
  (horas focadas / carga prevista) e ação **Editar**.
- Dados: `worker/schema.sql` (CREATE atualizado), `worker/migrations/0001_course_fields.sql`,
  scripts `db:migrate`/`db:migrate:remote`, `upsertCourse` com last-write-wins por `updated_at`,
  `repo.js` (create/update) e `pullFromServer` (merge de cursos por `updated_at`).

## 3. Notificações (bug de posição no desktop)
- Removidos os dois toasts mobile-only (`AchievementToast` e o `flash()` manual da `Session`).
- `src/state/store.jsx` — fila única de toasts (`celebrate` + novo `notify`).
- `src/components/Toasts.jsx` + CSS `.toast-*` — host ancorado: topo-centro no telefone, **canto
  inferior-direito** no desktop (≥900px), empilhável, acessível (`aria-live`). Conquista mantém a
  animação `badge-ignite` (momento especial).

## 4. Segurança da API/solicitações
- `worker/src/index.ts`:
  - **Gate de token** opcional (`APP_ACCESS_TOKEN`): `Authorization: Bearer`/cookie, comparação em
    tempo constante. Sem o segredo, segue aberto (dev).
  - **CORS travável** por `APP_ORIGIN` (sem ela, reflete a origem — dev).
  - **Rate limit** do `/ai/enrich` por IP (`AI_RATE_LIMIT`, janela fixa em D1 `rate_limits`).
  - **Teto de entrada** do enrich (`MAX_ENRICH_CHARS`, 100k) → 413.
  - **Erros sanitizados**: detalhe vai ao log do Worker; cliente recebe mensagem genérica.
  - **Allowlist** no `POST /settings` (só `theme`/`auto_save_interval`).
- `src/api/client.js` — envia o token quando definido (`getAppToken/setAppToken`, `localStorage`).
- `Settings.jsx` — campo de token, estado online/offline e pendências do outbox.
- `wrangler.toml` — documenta `APP_ACCESS_TOKEN`, `APP_ORIGIN`, `AI_RATE_LIMIT`.
- Distinção importante: o token de acesso ao app **não** é chave de terceiros (Gemini/Notion seguem
  como Worker Secrets, nunca no cliente).

## 5. Novas features
- **Backup local** (`src/lib/backup.js`): exportar/importar JSON de tudo (cursos, metas, sessões,
  notas, conquistas, gamificação, settings). Importação re-enfileira para sincronizar. UI em Settings.
- **Busca + filtro em Notas** (`Notes.jsx`): busca por título/conteúdo e filtro por curso (chips,
  distinção por forma), com estados vazios próprios.
- **Estado de sincronização** em Settings (online + pendências).

## Validação
- `npm run build` (Vite) — OK.
- `npx wrangler deploy --dry-run` — bundle do Worker OK.

## Pós-deploy (operacional)
1. `npm run db:migrate` (e `:remote`) nos bancos já existentes.
2. (Opcional, recomendado em produção) `wrangler secret put APP_ACCESS_TOKEN` e definir `APP_ORIGIN`
   no `wrangler.toml`; depois colar o token em Configurações → Acesso ao servidor.
