# Briefing de redesign — Tela inicial (Hoje / Dashboard)

> Escopo: **apenas a tela inicial** (`src/screens/Dashboard.jsx`, aba `today`). Nenhuma outra tela,
> nenhuma mudança de identidade visual. Entregável da sessão de design: nova composição do Dashboard.

---

## 0. Restrição inegociável: identidade visual NÃO muda

Igual ao resto do app (ver `docs/BRIEF-DESIGN.md` §0). Em resumo:

- **Cores:** preto e branco nos dois modos (`src/styles/tokens.css`). O degradê de marca
  `linear-gradient(135deg,#5a7d4a,#3a5fbf)` é a ÚNICA cor e só aparece em "momentos especiais"
  (ponto da logo, chip/tab ativo, FAB, anel de progresso, orbe do hero, badge de conquista). Não criar
  cor nova nem espalhar o degradê.
- **Fontes:** Bricolage Grotesque (display), Manrope (texto), JetBrains Mono (meta). Usar as classes
  `.t-hero/.t-screenTitle/.t-sectionTitle/.t-cardTitle/.t-bigNumber/.t-body/.t-meta`.
- **Distinção por forma, nunca por cor:** cursos pelo `CategoryGlyph`.
- **Reusar primitivas e tokens:** `Screen/ScrollArea/ScreenHeader/MetaLabel/PressableScale/EmptyState/Logo`
  (`src/components/primitives.jsx`), `ProgressRing`, `CategoryGlyph`, `ContributionGraph`, `card`, `btn`,
  `chip`, `grid-auto`, espaçamentos `--space-*`, raios `--radius-*`, sombras `--shadow-*`, movimento
  `--motion-*`/`--ease-*`. Criar componente novo só se nenhum existente servir.

A inovação permitida é de **layout, hierarquia, densidade, ritmo, estados e microcópia** — dentro do
sistema acima.

---

## 1. O que a tela é hoje

Arquivo: `src/screens/Dashboard.jsx`. Composição atual, de cima para baixo:

1. **Header** — kicker com saudação por horário ("Bom dia"…) + título = logo "Atlas.".
2. **Hero (card)** — orbe de degradê decorativo + **XP total** (número gigante, conta animada) +
   "X/Y METAS DA SEMANA" + **anel de streak** ("DIAS DE STREAK", progresso rumo a 7).
3. **Botão "Iniciar sessão"** (primário, largura cheia).
4. **Constância** — heatmap estilo GitHub (26 semanas) [adicionado recentemente].
5. **Metas da semana** — fileira de cartões com anel de progresso por curso (rola na horizontal no mobile).
6. **Recentes** — lista das últimas 6 sessões (curso, "há X", status, duração).

### Pontos fracos (hipóteses a validar)
- **Hero pesa em "pontos" (XP/streak) e pouco em "o que fazer agora".** A primeira tela de um app de
  estudo deveria responder rápido: *o que estudar / continuar?* — hoje isso some no meio.
- **Competição visual:** XP gigante + orbe + anel disputam atenção com o botão de ação e com o heatmap,
  todos de alto contraste. Falta um foco claro.
- **Redundância de "metas da semana":** aparece como contador no hero E como seção de anéis logo abaixo.
- **No desktop a tela vira uma coluna estreita de blocos empilhados** (a grade só reflui em "Recentes"),
  desperdiçando a largura; o hero fica largo e vazio.
- **Sessão em andamento não tem destaque na home:** se há uma sessão `running`/`paused`, a home não
  oferece "retomar" — o usuário precisa ir até a aba Sessão.
- **Estado de novo usuário** (sem cursos/sessões) cai em vários blocos vazios soltos, sem um onboarding.

---

## 2. Objetivo da nova home

Em ordem de prioridade, a tela inicial deve:

1. **Puxar para a ação principal:** iniciar uma nova sessão **ou retomar** a que está aberta. Idealmente
   sugerir *qual curso* (ex.: o de meta mais atrasada, ou o último estudado).
2. **Dar o pulso do hábito num relance:** streak + constância (heatmap) — o "estou mantendo o ritmo?".
3. **Mostrar progresso das metas da semana** sem duplicar informação.
4. **Permitir voltar ao que estava fazendo:** sessões/notas recentes.
5. XP e conquistas viram **reforço**, não o protagonista.

Princípio: **"continuar/estudar agora" no topo; "como vou indo" no meio; "histórico" embaixo.**

---

## 3. Dados disponíveis (o que dá para compor, sem backend novo)

Tudo já existe no cliente (Dexie) ou em libs:

- **Gamificação** (`db.gamification` id=1): `xp_total`, `streak_count`, `streak_last_day`.
- **Sessão ativa**: `db.study_sessions` com `status` em `running`/`paused` (há no máx. uma relevante).
  Tempo ao vivo via `liveFocusSeconds` (`src/db/repo.js`).
- **Metas da semana**: `weeklyGoalProgress()` (`src/lib/gamification.js`) → por curso: `progress/target`,
  `ratio`, `met`, `shape`, `kind`.
- **Constância**: `buildContributions()` + `ContributionGraph` (já pronto).
- **Recentes**: últimas sessões (`db.study_sessions` por `started_at`) e notas (`db.notes` por `updated_at`).
- **Cursos**: `db.courses` (agora com `institution`, `kind`, `status`, `workload_hours`, etc.).
- **Conquistas**: `db.achievements` (desbloqueadas) + catálogo `ACHIEVEMENTS`.
- **Tempo**: `formatDuration`, `relativeFromNow`, semana ISO em SP (`src/lib/time.js`).

Sugestões de derivações úteis (calculáveis no cliente): "minutos focados hoje", "minutos na semana",
"meta mais atrasada", "curso mais estudado", "horas até a próxima conquista de streak (7/30)".

---

## 4. Direções de layout (escolher/combinar — não é prescrição pixel a pixel)

### Bloco de topo — "Agora"
Um cartão de ação que muda conforme o estado:
- **Sessão ativa existe** → "Retomar sessão · {curso} · {tempo ao vivo}" com botão Retomar/Concluir.
- **Sem sessão** → "Iniciar sessão" + sugestão de curso (chips do(s) curso(s) com meta atrasada / último).
- **Novo usuário (sem curso)** → CTA "Criar primeiro curso".
Aqui o degradê (FAB/anel) é bem-vindo como momento especial.

### Bloco de pulso — "Seu ritmo"
Compactar streak + constância numa faixa coesa:
- Streak (anel de degradê, número) lado a lado com **minutos hoje / na semana**.
- Heatmap (`ContributionGraph`) logo abaixo, como a "prova" do ritmo.
- XP total entra aqui como meta discreta (mono), não como herói.

### Bloco de metas — "Semana"
Manter os anéis por curso (`ProgressRing` + `CategoryGlyph`), mas **remover o contador duplicado** do
hero. Mostrar "X/Y batidas" só uma vez.

### Bloco de retorno — "Continue de onde parou"
Recentes (sessões e/ou notas), com toque para abrir a nota.

### Responsividade
- **Mobile:** coluna única, ordem = Agora → Ritmo → Semana → Recentes.
- **Desktop (≥900px):** aproveitar a largura. Ex.: grade de 2 colunas — coluna esquerda "Agora + Ritmo
  (heatmap)", coluna direita "Semana + Recentes" — ou um topo full-width "Agora" e abaixo 2–3 colunas.
  O `app-main` já é fluido; usar `grid` com `minmax` (há exemplos em `global.css`).

---

## 5. Estados a cobrir (hoje faltam)

1. **Novo usuário** (0 cursos): home vira onboarding de 1 passo ("Crie seu primeiro curso") — não 4 cards vazios.
2. **Tem curso, 0 sessões:** destacar "Iniciar primeira sessão"; heatmap todo em nível 0 com microcópia;
   metas vazias com convite a definir metas.
3. **Sessão em andamento:** topo vira "Retomar".
4. **Ritmo cheio:** dia já estudado / streak ativo — reforço positivo discreto (sem confete; momento
   especial só nos anéis/badges).
5. **Offline / 401:** a home não deve quebrar (já é local-first); o banner de token (global) cuida do 401.

---

## 6. Microcópia (pt-BR, tom Atlas: sóbrio, direto, encorajador sem ser fofo)

- Saudação por horário pode ficar, mas considerar trocar o subtítulo por algo acionável
  ("Pronto para focar?" / "{N} min hoje").
- Evitar jargão de gamificação exagerado. "Streak" pode virar "ofensiva" ou "dias seguidos" (validar).
- Estados vazios curtos e com 1 ação clara.

---

## 7. Perguntas em aberto (decidir com o autor antes de fechar o layout)

1. O **XP** deve continuar visível na home, e com que peso? (sugestão: discreto, não-herói)
2. **Sugestão de curso** ao iniciar sessão: por meta mais atrasada, por último estudado, ou manual?
3. Mostrar **notas recentes** junto com sessões, ou só sessões?
4. No desktop, prefere **2 colunas** ou manter coluna única centralizada (como hoje)?
5. Manter a **saudação por horário** no header?

---

## 8. Restrições técnicas / arquivos

- Mexer só em `src/screens/Dashboard.jsx` (e, se necessário, criar componentes em `src/components/` e
  estilos em `src/styles/global.css`). Não tocar em outras telas.
- Reaproveitar `ContributionGraph`, `ProgressRing`, `CategoryGlyph`, `liveFocusSeconds`,
  `weeklyGoalProgress`, helpers de `time.js`.
- Cobrir os 4 estados (vazio/carregando/conteúdo/erro) e os dois temas (claro/escuro).
- Respeitar `prefers-reduced-motion` (as animações `rise`/count-up já respeitam; manter o padrão).

---

_Referência de intenção. A composição final é livre dentro de §0._
