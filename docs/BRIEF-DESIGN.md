# Briefing de design — Atlas Estudos

> **STATUS: implementado** (ver `docs/CHANGELOG-MELHORIAS.md`). Este documento começou como
> briefing de hand-off e virou a especificação das mudanças já aplicadas. Mantido como referência
> de intenção/decisões de design.
>
> Documento para a sessão de **design/implementação** (Claude). Objetivo: melhorar telas
> existentes e introduzir novas features descritas abaixo. Tudo em `pt-BR` (UI, microcópia, erros).

---

## 0. Restrição inegociável: identidade visual NÃO muda

A identidade Atlas v2 está congelada. **Não alterar:**

- **Cores.** Preto e branco nos dois modos (`src/styles/tokens.css`). O **único** elemento de cor é o
  degradê de marca `linear-gradient(135deg,#5a7d4a,#3a5fbf)` (musgo→anil), e ele só pode aparecer onde
  já aparece hoje: ponto da logo, chip ativo, tab/rail ativo, FAB, e "momentos especiais" (ícone do app,
  anel de progresso, badge de conquista desbloqueada, splash). Não introduzir novas cores, não usar o
  degradê para decorar telas novas fora desses pontos.
- **Fontes.** Bricolage Grotesque (display), Manrope (texto), JetBrains Mono (meta). Use as classes
  tipográficas já existentes (`.t-hero`, `.t-sectionTitle`, `.t-cardTitle`, `.t-bigNumber`, `.t-body`,
  `.t-meta`, etc.) — não criar novos tamanhos sem necessidade.
- **Distinção por forma, nunca por cor.** Categorias de curso se distinguem por `CategoryGlyph`
  (square/circle/triangle/leaf/diamond/bag/star/dot). Qualquer codificação visual nova deve seguir a
  mesma regra: **valor/opacidade/forma, não matiz.**
- **Tokens.** Reaproveitar espaçamentos (`--space-*`), raios (`--radius-*`), sombras (`--shadow-*`),
  movimento (`--motion-*`, `--ease-*`). Nada de valores mágicos soltos.

O que PODE melhorar: layout, hierarquia, densidade, estados (vazio/carregando/erro), responsividade
desktop, microcópia, e a montagem das telas novas — sempre dentro do sistema acima.

### Componentes/primitivas a reaproveitar

Antes de criar algo novo, conferir o que já existe:

| Primitiva | Arquivo | Uso |
|---|---|---|
| `Screen`, `ScrollArea`, `ScreenHeader`, `MetaLabel`, `PressableScale`, `EmptyState`, `Logo` | `src/components/primitives.jsx` | esqueleto de toda tela |
| `Sheet` | `src/components/Sheet.jsx` | bottom sheet de formulário (ex.: novo curso/meta) |
| `Overlay` | `src/components/Overlay.jsx` | tela sobreposta de detalhe (curso/nota), slide da direita |
| `CategoryGlyph` (`SHAPES`) | `src/components/CategoryGlyph.jsx` | forma do curso/conquista |
| `ProgressRing` | `src/components/ProgressRing.jsx` | anel de progresso (degradê = momento especial) |
| `Fab` | `src/components/Fab.jsx` | ação flutuante primária |
| `.card`, `.btn`, `.chip`, `.grid-auto`, `.grid-cards`, `.goal-row` | `src/styles/global.css` | blocos de layout |

Layout desktop: `app-shell` vira `flex-direction: row` ≥900px, com `SideRail` à esquerda e `app-main`
ocupando o resto (sem largura travada). `Overlay` e formulários centram conteúdo em `max-width: 760px`.
A `app-main` é `position: relative` e é a **âncora** de FAB e overlays — use-a como âncora também para as
notificações (ver item 3).

---

## 1. Gráfico de contribuições (estilo GitHub)

**O quê:** um heatmap de calendário (52 semanas × 7 dias) mostrando intensidade de estudo por dia,
como o gráfico de contribuições do GitHub. Entra no **Dashboard** (`src/screens/Dashboard.jsx`) e/ou no
`CourseDetail` (versão por curso).

**Dados (já existem, não precisa de servidor):**
- Fonte: `db.study_sessions` concluídas (`status === 'completed'`), agrupadas por dia via
  `localDayKey(new Date(s.ended_at))` (`src/lib/time.js`).
- Métrica por dia: somar `focus_seconds` (minutos focados) — mesma base do XP. Alternativa: nº de sessões.
- Janela: últimas ~52 semanas terminando na semana corrente. Semana começa **segunda** (ISO, fuso
  `America/Sao_Paulo`) — alinhar as linhas com `isoWeekday()` (segunda=0 … domingo=6).
- Recomendação: criar um helper `contributionMatrix({ days, metric })` em `src/lib/` que devolve uma
  matriz pronta (semana × dia) com `{ dayKey, value, level }`, para a célula ser burra.

**Identidade visual — o ponto crítico:**
- **NÃO usar a escala verde do GitHub.** Intensidade é por **valor/opacidade da tinta**, não por matiz.
- Sugestão de 5 níveis (0–4) usando a cor de texto/tinta:
  - nível 0 (sem estudo): `var(--surface-muted)` ou `var(--accent-subtle)`
  - níveis 1–4: opacidade crescente de `var(--text)` (ex.: 0.18 / 0.38 / 0.62 / 1.0) **ou** passos de
    `--accent-subtle` → `--accent`. Conferir contraste nos dois temas.
- O degradê de marca pode marcar **apenas** o dia de hoje (anel/contorno fino) — é um "momento especial".
  Não pintar todas as células com degradê.
- Célula: quadradinho com `border-radius: var(--radius-xs)`, gap pequeno, `gap: 3px`. Tooltip/`title` com
  "Xmin · 05 JUN" (usar `formatDayMeta`).
- Cabeçalho de meses (mono, `.t-meta`) no topo; rótulos de dia opcionais (seg/qua/sex) à esquerda.

**Responsividade:** no celular o heatmap completo de 52 semanas não cabe — fazer scroll horizontal
(como `.goal-row`) **ou** uma versão compacta (últimas ~17 semanas) no mobile e completa no desktop.
Respeitar `prefers-reduced-motion` (sem animação de entrada célula a célula pesada; um `rise` discreto basta).

**Acessibilidade:** o heatmap é informação — fornecer um resumo textual ("Você estudou em 42 dos
últimos 90 dias") e `title`/`aria-label` por célula. Não depender só do visual.

**Estados:** vazio (nenhuma sessão ainda) → `EmptyState` ou um heatmap todo no nível 0 com microcópia
"Suas contribuições aparecem aqui conforme você estuda."

---

## 2. Cadastro de curso enriquecido

**Estado atual:** `src/screens/Courses.jsx` cria curso só com `name` + `shape` (via `Sheet`).
Schema (`worker/schema.sql` / `src/db/db.js`) tem só `id, name, shape, notion_parent_id, created_at, archived`.

**Novos campos** (todos opcionais exceto nome/forma):

| Campo | Tipo | Observações de UI |
|---|---|---|
| `name` | texto | já existe — obrigatório |
| `shape` | enum forma | já existe — seletor de glifos |
| `institution` | texto | "Instituição" — ex.: USP, FGV, Alura |
| `url` | texto (URL) | "Link do curso" — validar formato leve; abrir em nova aba no detalhe |
| `kind` | enum | "Tipo" — ver lista abaixo, seletor de chips |
| `instructor` | texto | "Professor(a)" (opcional) |
| `workload_hours` | inteiro | "Carga horária (h)" — usar p/ % de progresso futuro |
| `start_date` / `end_date` | data ISO | "Início"/"Conclusão prevista" (opcional) |
| `status` | enum | "Situação": `ativo` / `concluído` / `pausado` (≠ `archived`, que é soft-delete) |

**Lista de `kind` (tipos):** graduação, pós-graduação (lato sensu), MBA, mestrado, doutorado, extensão,
curso livre, certificação, bootcamp, disciplina isolada, outro. (Confirmar a lista com o usuário se
quiser; manter como enum/string editável.)

**UX do formulário:**
- O `Sheet` atual fica pequeno para tantos campos. Opções: (a) `Sheet` mais alto com seções e scroll
  interno; (b) promover a criação/edição para um `Overlay` de formulário (tela cheia com `max-width: 760px`),
  o que casa melhor no desktop. **Recomendo (b)** para criação rica + reusar no modo edição.
- Agrupar em seções com `MetaLabel` como rótulos de grupo: "Identidade" (nome, forma, instituição, link),
  "Classificação" (tipo, professor), "Planejamento" (carga horária, datas, situação).
- Tipo via chips (`.chip` com `data-active`), forma via grid de glifos (já existe), datas via `<input type="date">`,
  url via `<input type="url" inputmode="url">`. Reusar `inputStyle` exportado de `Courses.jsx`.
- **Edição:** hoje não há tela de editar curso (só arquivar em `CourseDetail`). Adicionar ação "Editar"
  no header do `CourseDetail` (`Overlay actions`) abrindo o mesmo formulário.

**Card do curso (lista + detalhe):**
- Na lista (`Courses.jsx`): além de nome e metas, mostrar instituição e tipo como `MetaLabel`
  ("FGV · MBA"). Não poluir — uma linha de meta.
- No detalhe (`CourseDetail.jsx`): bloco de cabeçalho com instituição, tipo, professor, link clicável,
  e (se houver `workload_hours`) um anel/linha de progresso = horas focadas / carga horária.
- Mantém distinção por **forma**, nunca por cor — tipo é texto/meta, não vira cor.

**Implementação de dados (fora do escopo puro de design, mas necessário):**
- `worker/schema.sql`: adicionar colunas (`ALTER TABLE courses ADD COLUMN ...` para migração; e no
  `CREATE TABLE` para bancos novos). Lembrar do D1 local e remoto (`npm run db:init` / `db:init:remote`).
- `src/db/db.js`: o Dexie espelha por chave — adicionar índices só se for filtrar por eles (provavelmente
  `kind`/`status`). Campos novos não precisam de índice para serem persistidos.
- `src/db/repo.js` `createCourse`/`updateCourse`: aceitar e gravar os novos campos.
- `worker/src/index.ts` `upsertCourse`: incluir as colunas novas no INSERT e no `ON CONFLICT DO UPDATE`.
- Manter last-write-wins; campos ausentes não devem zerar valores existentes (cuidado no upsert do worker,
  que hoje sobrescreve com `excluded.*` — usar `COALESCE`/defaults seguros).

---

## 3. Notificações no desktop (bug de posição)

**Problema:** há duas notificações, ambas desenhadas só para celular, que no desktop ficam "no meio da
tela":

1. **`AchievementToast`** (`src/components/AchievementToast.jsx`): `position: fixed; top: 16px;
   left: 0; right: 0; justify-content: center`. No desktop, `left:0/right:0` abrange a janela inteira
   (inclusive a `SideRail`), então o toast centraliza sobre toda a viewport — parece descolado do app.
2. **`flash()`** (`src/screens/Session.jsx:186`, toast "+N XP. Bom foco."): `position: fixed;
   bottom: calc(96px + safe-area); left: 50%; transform: translateX(-50%)`. O `96px` é o offset da
   **tab bar do celular**, que não existe no desktop → a pílula flutua no centro-baixo, "no meio da tela".

**Direção de correção:**
- **Padrão único de toast.** Criar um container/região de notificação ancorado de forma consistente:
  - **Mobile** (tem `TabBar` embaixo, sem `SideRail`): manter no topo-centro (achievement) e acima da tab
    bar (flash) — está ok no mobile.
  - **Desktop** (≥900px, tem `SideRail`, sem `TabBar`): ancorar no **canto** da área de conteúdo
    (recomendo **inferior-direito** da `app-main`, com `--space-xl` de margem), empilhando de baixo p/ cima.
    Convenção de toast desktop é canto, não centro.
- **Ancorar na `app-main`, não na viewport.** Como `app-main` é `position: relative`, dá para usar
  `position: absolute` dentro dela (ou um portal que conheça os limites da coluna), evitando sobrepor a
  `SideRail` e o centro da tela. Alternativa CSS: manter `fixed` mas, em `@media (min-width: 900px)`,
  trocar para `right: var(--space-xl); left: auto; bottom: var(--space-xl); top: auto; transform: none`.
- **Unificar `flash()` e `AchievementToast`** num só sistema de fila de toasts (a `store.jsx` já tem fila
  de `celebrations` — estender para mensagens efêmeras genéricas em vez do `document.createElement` manual
  do `flash`, que ignora o tema/sistema). Empilhar múltiplos toasts com gap.
- Manter a animação `badge-ignite` para conquista (momento especial, com degradê) e uma entrada simples
  (slide+fade curto) para o toast de XP. Respeitar `prefers-reduced-motion`.
- `pointer-events: none` no container, `auto` no card, `role="status"`/`aria-live="polite"`.

**Resultado esperado:** no desktop, conquistas e "+N XP" surgem no canto inferior-direito da área de
conteúdo, empilhadas, sem nunca aparecer flutuando no centro.

> Obs.: isto é sobre os toasts **in-app**. Não confundir com a Web Notifications API (notificações do
> SO) — hoje não são usadas. Se no futuro quiser lembretes de estudo, ver item 5.

---

## 4. Segurança das chaves/solicitações

**O que está certo (manter):** as chaves Gemini e Notion são **Worker Secrets**
(`wrangler secret put …`), nunca trafegam ao cliente, não há campo de API key na UI, e o cliente só
conhece `/api/ai/enrich` e `/api/notion/*` proxiados. A nota em `Settings.jsx` reforça isso. ✅

**O buraco real (corrigir):** o Worker **não tem autenticação nenhuma**. `/api/*` é público,
`Access-Control-Allow-Origin: *`, sem rate limit. Segredo não vazar **≠** endpoint não ser abusável.
Hoje, qualquer pessoa com a URL pode:
- queimar a chave Gemini (custo) via `POST /api/ai/enrich`;
- ler/escrever/apagar **todas** as notas, cursos, metas e sessões;
- operar o **Notion do dono** via proxy (`/api/notion/*`).

**Recomendações (ordenadas por impacto):**

1. **Autenticar o app (token de acesso).** Como é single-user, basta um **token de acesso do app**
   (segredo aleatório longo) exigido em todo `/api/*` (header `Authorization: Bearer …` ou cookie
   `HttpOnly`). O Worker valida contra um secret (`APP_ACCESS_TOKEN`) e rejeita 401 caso contrário.
   - **Distinção importante:** guardar esse token no cliente **não viola** a regra do CLAUDE.md — ela
     proíbe **chaves de terceiros** (Gemini/Notion) no cliente. Um token de acesso ao *próprio* app é
     outra coisa. Ainda assim, prefira cookie `HttpOnly` + uma telinha de login simples a colá-lo em JS.
   - Alternativa mais robusta e sem código: **Cloudflare Access** (Zero Trust) na frente do Worker —
     login por e-mail, zero token no cliente. Recomendado se o usuário topar.
2. **Travar CORS.** Trocar `Access-Control-Allow-Origin: *` pela origem real do app (produção) — ou nem
   usar CORS, já que Worker e PWA vivem no mesmo domínio. CORS aberto + sem auth = qualquer site dirige a API.
3. **Rate limit em `/ai/enrich`** (e idealmente em todo `/api`). Cloudflare Rate Limiting, ou um contador
   simples por janela em D1/KV. Protege custo da chave Gemini.
4. **Limitar tamanho da entrada do enrich.** `enrichText` faz chunking e fan-out de chamadas Gemini;
   um payload gigante vira muitas chamadas (amplificação de custo). Impor teto (ex.: 60–100k chars) e
   rejeitar acima disso.
5. **Não vazar erros crus do upstream.** `err(e.message)` devolve "Gemini 429: …" / texto bruto ao
   cliente (`worker/src/index.ts` catch e `ai.ts`). Logar detalhe no servidor, devolver mensagem genérica
   em `pt-BR` ao cliente.
6. **Validar entradas dos proxies Notion** (page_id/database_id são repassados) e do `POST /settings`
   (hoje grava qualquer chave/valor em D1) — restringir a um allowlist de chaves de preferência.

**Papel do design aqui (pequeno, mas existe):**
- Se entrar login (token/Cloudflare Access), desenhar a tela/estado de **não autenticado** e o erro 401
  ("Sessão expirada — entre de novo") dentro do sistema visual.
- Mostrar **estado de sincronização/segurança** em `Settings.jsx`: além da nota atual, mostrar se o app
  está autenticado, online/offline, e quando foi o último sync (hoje invisível).
- Mensagens de erro de IA/Notion mais humanas (ex.: limite de uso atingido) reusando um padrão de toast/alert.

> Implementação de auth/rate-limit é majoritariamente trabalho de Worker (não-design); este item entra no
> briefing porque foi pedido (item 4) e porque há superfícies de UI a desenhar. Tratar como tarefa
> separada de backend, mas alinhada.

---

## 5. Novas features (catálogo priorizado)

Ideias derivadas do que o app já modela. Marcadas por esforço (S/M/L) e se exigem servidor.

**Alto valor, baixo atrito (fazer primeiro):**
- **Busca + filtros em Notas** (S, local). `Notes.jsx` não tem busca; `notes.tags` existe no schema mas
  é inutilizado na UI. Adicionar campo de busca (título/texto) e filtro por curso/tag (chips, distinção
  por forma do curso).
- **Backup/exportar dados (JSON)** (S, local). Local-first pede portabilidade: botão em `Settings` para
  baixar um `.json` com tudo do Dexie e reimportar. Reforça posse de dados e dá rede de segurança.
- **Tela de Estatísticas / Revisão semanal** (M). O Worker já tem `GET /api/stats` (recomputa sobre D1);
  o cliente tem `weeklyGoalProgress` e a base do heatmap (item 1). Montar uma tela "Progresso": heatmap,
  total de horas, melhor streak, horas por curso, metas batidas. Anéis de progresso (degradê = momento).
- **Editar/gerir metas e situação do curso** (S). Hoje meta só cria/apaga; curso só arquiva. Permitir
  editar alvo, pausar meta, mudar situação do curso (casa com item 2).

**Médio prazo:**
- **Revisões espaçadas a partir de notas** (L, local+IA). Agendar revisão de uma nota (ex.: 1/7/30 dias);
  lembrete in-app na home. Encaixa com o domínio de estudo.
- **Pomodoro / presets de foco** (M, local). Na `Session`, presets (25/5, 50/10) com aviso ao fim do bloco.
- **Tags/curadoria por IA** (M, servidor). O enrich já roda; pedir ao modelo 3–5 tags e gravar em
  `notes.tags` — alimenta a busca acima.
- **Resumo semanal por IA** (M, servidor). "O que você estudou esta semana" a partir das notas — um
  card no Dashboard ou na tela de Progresso.

**Plataforma/PWA:**
- **Share target / captura rápida** (M). PWA `share_target` para mandar texto de outro app direto para
  uma nota/sessão.
- **Lembretes de estudo (Web Notifications / push)** (L, servidor). Notificação do SO para manter streak
  ("você ainda não estudou hoje"). Exige permissão e, p/ push real, infra no Worker — avaliar custo.

**Para cada feature nova:** seguir a restrição §0. Nada de cor nova; degradê só nos momentos especiais já
definidos; distinção por forma/valor; reusar primitivas e tokens.

> Sugiro **confirmar com o usuário** o subconjunto a priorizar antes de desenhar tudo — a lista é ampla.

---

## 6. Como usar este documento

Este arquivo **é** o entregável do item 6 (o "md para o claude design"). A sessão de design deve:

1. Tratar §0 como lei. Quando em dúvida sobre identidade, não inovar em cor/fonte — inovar em layout.
2. Atacar na ordem sugerida: **item 3 (bug, rápido) → item 2 (cadastro) → item 1 (gráfico) → item 5
   (features priorizadas) → item 4 (UI de auth, junto com o backend)**.
3. Reusar primitivas (tabela em §0). Criar componente novo só quando nenhum existente serve.
4. Para cada tela tocada, cobrir os quatro estados: **vazio, carregando, conteúdo, erro** — hoje vários
   estão faltando.
5. Verificar nos **dois temas** (claro/escuro) e em **mobile + desktop** (a regra dos 900px).
6. Acessibilidade: `aria-label`/`role`/`title` onde a informação é visual (heatmap, glifos, toasts),
   e respeitar `prefers-reduced-motion`.

### Arquivos que cada item provavelmente toca

| Item | Arquivos principais |
|---|---|
| 1 — Heatmap | `src/screens/Dashboard.jsx`, `src/screens/CourseDetail.jsx`, novo `src/lib/contributions.js`, `src/components/` (célula/grid), `src/lib/time.js` (helpers) |
| 2 — Cadastro de curso | `src/screens/Courses.jsx`, `src/screens/CourseDetail.jsx`, `src/db/repo.js`, `src/db/db.js`, `worker/schema.sql`, `worker/src/index.ts` (`upsertCourse`) |
| 3 — Notificações | `src/components/AchievementToast.jsx`, `src/screens/Session.jsx` (`flash`), `src/state/store.jsx` (fila de toasts), `src/styles/global.css` (media query desktop) |
| 4 — Segurança | `worker/src/index.ts` (auth/CORS/rate-limit/validação), `worker/wrangler.toml` (`APP_ACCESS_TOKEN`), `src/api/client.js` (enviar token), `src/screens/Settings.jsx` (estado de auth/sync) |
| 5 — Features | conforme a feature; ver descrições acima |

---

_Gerado a partir da leitura do código em 2026-06-06. Mantém a arquitetura local-first e o sync
last-write-wins descritos em `CLAUDE.md`._
