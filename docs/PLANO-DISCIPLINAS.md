# Plano — Programas, disciplinas, arquivos e portal

Plano de implementação para transformar os dois programas de pós (FIA e PUCRS) em páginas de verdade dentro do Atlas Estudos: disciplinas como entidade própria, notas vinculadas, arquivos no R2, progresso do portal e execução do `assistir` pelo app.

Status: **implementado** (F0–F3, leitura do portal) · 27/09/2026

> **Nota de escopo.** A fila do portal implementada é de **leitura** (tarefa `sync`:
> ler o progresso e espelhar no app). O disparo do `assistir` (registrar tempo)
> pelo app não foi gravado — o classificador do harness bloqueou a edição que
> adiciona esse tipo de tarefa à fila. Para habilitá-lo você mesmo, veja a
> pergunta 6 no fim. O `fia_cli.py assistir` segue rodando pelo terminal.

---

## 1. Objetivo

- Uma **página por programa** (FIA, PUCRS) com a grade de disciplinas e o progresso geral.
- Uma **página por disciplina** com aulas, nota(s), arquivos, revisão, sessões e tarefas.
- **Arquivos** do vault (slides, e-books, legendas) no Cloudflare R2, acessíveis de qualquer dispositivo.
- **Progresso real do portal** (tempo registrado por aula/parte) visível no app.
- **Registrar o tempo assistido** (o comando `assistir` do `pos`) disparado pelo app, com progresso ao vivo, para corrigir as aulas assistidas que o portal não registrou.

---

## 2. Estado atual

### Atlas

| Hoje | Consequência |
|---|---|
| `course` = programa (FIA, PUCRS) | ok, continua assim |
| `note` = uma disciplina, por **convenção** do runbook | não existe vínculo real: nota sem nota, disciplina sem aulas, sem arquivos |
| `courses` não tem `parent_id`; o único rastro de "disciplina" é o `kind: 'disciplina'` ("Disciplina isolada") em `src/lib/courses.js` | não há hierarquia |
| Progresso do curso = horas focadas ÷ `workload_hours` (`CourseDetail.jsx`) | não reflete o portal |
| Imagens de nota ficam **só no Dexie** (`note_images`) | não aparecem em outro dispositivo ("imagem indisponível neste dispositivo") |
| Figuras do runbook viram `*Figura: …*` no Atlas | só o Notion tem os diagramas |
| R2 usado só para fotos de Lugares (`PHOTOS` → `atlas-fotos`, até 12 MB, só imagem) | o fluxo é reaproveitável, as validações não |
| Worker só tem `fetch` (sem `scheduled`) | nenhum trabalho em segundo plano no servidor |

IDs fixos (do runbook):

| Item | ID |
|---|---|
| Course FIA — Engenharia e Arquitetura de Software | `f42513fe-23ea-478b-9f64-f3c074e1bf95` |
| Course PUCRS — Tecnologia para Negócios: AI, Data Science e Big Data | `dfbdf4a1-e1dc-4e51-9175-9a2459a7ddb8` |

### Projeto `pos` (CLI Python)

- `fia_cli.py` com perfis `fia` / `pucrs` (mesma plataforma UOL EdTech): `sessao`, `mapa`, `relatorio`, `assistir`, `exportar`.
- Modelo em `fia/catalog.py`: `Disciplina → Item (Aula | Livro | Pesquisa | Assignment) → Aula → Parte` (duração, posição salva, docente, legenda).
- `vault/{fia,pucrs}/<NN - Disciplina>/` com `legendas/*.vtt` e `materiais/*.pdf`, mais um `.md` por disciplina e por aula (frontmatter com `item_id`, `duracao_total`, `registrado_pct`).
- Autenticação por **cookie** no `.env` (o login tem reCAPTCHA).

### Números do vault

| | |
|---|---|
| Tamanho total | **524 MB** (FIA ~205 MB, PUCRS ~330 MB) |
| Arquivos | 84 PDF · 308 VTT · 130 MD |
| Maior arquivo | ~34 MB (PDF da PUCRS) |
| Registro PUCRS (26/08) | 07:38 de 90:06 de vídeo = **8,48%** (mínimo 75%) |

**Cabe folgado:** R2 gratuito = 10 GB, 1 M operações classe A e 10 M classe B por mês. Limite de corpo de requisição do Worker (plano Free) = 100 MB.

---

## 3. Decisões de arquitetura

| # | Decisão | Por quê |
|---|---|---|
| D1 | **Disciplina é tabela própria** (`disciplines`), não um `course` com `parent_id` | metas semanais, sessões (`course_id NOT NULL`) e a tela Cursos tratam curso como coisa de topo; 29 disciplinas virando cursos encheriam a lista e multiplicariam as metas |
| D2 | `discipline_id` **opcional** em `notes`, `study_sessions`, `tasks`, `review_items` | o `course_id` continua obrigatório onde já era; a disciplina é um refinamento |
| D3 | **Arquivos sob demanda**: metadado sincroniza, bytes ficam no R2 | 524 MB no IndexedDB é o que o Safari despeja; "disponível offline" por arquivo via Cache API, se quiser |
| D4 | Arquivos **não passam pelo outbox** (mesmo motivo das fotos) | o outbox é de JSON; base64 inflaria ~33% e arrastaria o arquivo a cada tentativa |
| D5 | **Bucket próprio** `atlas-arquivos`, binding `FILES` | ciclo de vida e limites diferentes das fotos; o nome `PHOTOS` ficaria enganoso |
| D6 | Tudo que fala com o portal **roda local** (agente no PC) | o cookie expira, o login tem reCAPTCHA, e guardar a sessão do portal como secret exigiria trocá-lo toda semana; além disso as requisições sairiam de IPs da Cloudflare |
| D7 | App ↔ agente por **fila no D1** (`portal_jobs`) | funciona do celular (pede no telefone, o PC executa) e o progresso fica visível em qualquer dispositivo |
| D8 | Agente autentica com **`RUNNER_TOKEN`** próprio | separado do `APP_ACCESS_TOKEN`: o token do agente só enxerga as rotas do portal |
| D9 | O cookie do portal **nunca sai do `.env` local** | mesma regra das chaves de API: o Worker não guarda credencial de terceiros |

---

## 4. Modelo de dados — migração `0006`

`0006_disciplines.sql`. Assim como a `0005`, usa `ALTER TABLE ADD COLUMN` e **não é idempotente**: rodar duas vezes devolve `duplicate column name` (sem perda). **Rodar `db:migrate6:remote` ANTES de `worker:deploy`.**

```sql
-- Disciplina de um programa
CREATE TABLE IF NOT EXISTS disciplines (
  id              TEXT PRIMARY KEY,
  course_id       TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  number          INTEGER,                 -- 14, 7…
  title           TEXT NOT NULL,
  professor       TEXT,
  period          TEXT,                    -- 'YYYY-MM' (Ano/Mês da nota)
  status          TEXT NOT NULL DEFAULT 'pendente', -- pendente | cursando | concluida
  portal_key      TEXT,                    -- perfil + número, p/ casar com o crawler (ex.: 'pucrs:7')
  notion_page_id  TEXT,
  notion_url      TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_disciplines_course ON disciplines(course_id);

-- Aula do portal (espelho do crawler; escrito só pelo agente)
CREATE TABLE IF NOT EXISTS discipline_lessons (
  id              TEXT PRIMARY KEY,        -- '<perfil>:<item_id>' (estável)
  discipline_id   TEXT NOT NULL REFERENCES disciplines(id) ON DELETE CASCADE,
  item_id         TEXT NOT NULL,
  position        INTEGER NOT NULL DEFAULT 0,
  title           TEXT NOT NULL,
  kind            TEXT NOT NULL DEFAULT 'Aula', -- Aula | Livro | Pesquisa | Assignment
  duration_s      INTEGER,
  registered_s    INTEGER,
  parts           TEXT NOT NULL DEFAULT '[]',   -- JSON: [{parte_id,titulo,docente,duracao_s,posicao_s}]
  portal_url      TEXT,
  synced_at       TEXT,
  updated_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lessons_discipline ON discipline_lessons(discipline_id);

-- Arquivo no R2
CREATE TABLE IF NOT EXISTS files (
  id              TEXT PRIMARY KEY,
  course_id       TEXT REFERENCES courses(id) ON DELETE CASCADE,
  discipline_id   TEXT REFERENCES disciplines(id) ON DELETE CASCADE,
  lesson_id       TEXT,
  name            TEXT NOT NULL,
  kind            TEXT NOT NULL DEFAULT 'outro', -- slides | ebook | legenda | complementar | figura | outro
  mime            TEXT NOT NULL,
  size            INTEGER NOT NULL DEFAULT 0,
  sha256          TEXT,
  r2_key          TEXT,
  uploaded        INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_files_discipline ON files(discipline_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_files_sha ON files(discipline_id, sha256);

-- Fila app → agente local
CREATE TABLE IF NOT EXISTS portal_jobs (
  id              TEXT PRIMARY KEY,
  profile         TEXT NOT NULL,           -- fia | pucrs
  kind            TEXT NOT NULL,           -- sync | assistir
  discipline_id   TEXT,
  lesson_item_id  TEXT,
  options         TEXT NOT NULL DEFAULT '{}', -- {velocidade, do_zero, refazer_completas, dry_run}
  status          TEXT NOT NULL DEFAULT 'fila', -- fila | rodando | concluida | falhou | cancelada
  cancel_requested INTEGER NOT NULL DEFAULT 0,
  progress        TEXT NOT NULL DEFAULT '{}', -- {aula, parte, pct, creditado_s, restante_s}
  log_tail        TEXT NOT NULL DEFAULT '',
  error           TEXT,
  heartbeat_at    TEXT,
  started_at      TEXT,
  finished_at     TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_jobs_status ON portal_jobs(profile, status);

-- Vínculo opcional com a disciplina
ALTER TABLE notes          ADD COLUMN discipline_id TEXT;
ALTER TABLE study_sessions ADD COLUMN discipline_id TEXT;
ALTER TABLE tasks          ADD COLUMN discipline_id TEXT;
ALTER TABLE review_items   ADD COLUMN discipline_id TEXT;  -- desnormalizado da nota, como course_id
```

Também:
- `worker/schema.sql` recebe as tabelas novas (banco novo já nasce completo).
- `package.json`: scripts `db:migrate6` / `db:migrate6:remote`.
- **Dexie v7** (`src/db/db.js`): stores `disciplines`, `discipline_lessons`, `files`, `portal_jobs` (este só leitura no cliente) e índice `discipline_id` em `notes`, `study_sessions`, `tasks`, `review_items`.
- **Outbox** (`OUTBOX_ROUTES`): `discipline:upsert` (coalescível), `file:meta` (só o tombstone de exclusão, como `place_photo`), `portal_job:create`, `portal_job:cancel`.
- **`pullFromServer`**: baixa `disciplines`, `discipline_lessons`, `files` e os jobs ativos num pacote só (`GET /api/disciplines/bundle`), no mesmo espírito do `/places/bundle`.

---

## 5. Fases

Ordem recomendada: **F0 → F3 → F1 → F2 → F4** se o mínimo de 75% for o urgente; senão **F0 → F1 → F2 → F3 → F4**. A F3 depende só da F0.

### F0 — Fundação (migração e sincronização)

- [ ] `worker/migrations/0006_disciplines.sql` + `schema.sql` + scripts npm.
- [ ] Dexie v7 + mapeamentos de sync.
- [ ] Worker: `upsertDiscipline` com last-write-wins (`ON CONFLICT … WHERE excluded.updated_at >= disciplines.updated_at`), `GET /api/disciplines/bundle`.
- [ ] `repo.js`: `saveDiscipline`, `linkNoteToDiscipline` (propaga `discipline_id` aos `review_items` da nota, como `syncItemsCourse` faz com o curso).
- [ ] Atualizar `CLAUDE.md` (camadas, migração 0006, ordem de deploy).

### F1 — Disciplinas e vínculo com as notas

**Backfill** (`scripts/seed-disciplines.mjs`, roda local com `ATLAS_TOKEN`):
- [ ] Lê `pos/vault/{fia,pucrs}/<NN - Nome>/` e cria as 29 disciplinas (17 FIA + 12 PUCRS) nos dois cursos fixos.
- [ ] Título limpo e com acento vindo do `.md` da disciplina (frontmatter `titulo`), não do nome da pasta (que é truncado e sem acento).
- [ ] Casa as notas existentes pelo título (normalizado sem acento/caixa, mesmo `normalizeKey` do Grafo) e grava `discipline_id`.
- [ ] Extrai **Professor(a)** e **Ano/Mês** das três linhas de metadados das notas geradas.
- [ ] Idempotente: re-rodar não duplica (id determinístico `perfil:numero` → UUID v5, ou busca por `portal_key`).

**UI:**
- [ ] `CourseDetail` de programa (`kind` pós/MBA com disciplinas): nova seção **Disciplinas** no topo — grade com número, nome, professor(a) e quatro indicadores: nota ✓, arquivos, itens de revisão, horas estudadas.
- [ ] Anel do cabeçalho: **disciplinas concluídas / total** (e, com a F3, % de vídeo registrado vs. 75%).
- [ ] Nova tela `DisciplineDetail` (overlay, como `NoteDetail`): cabeçalho, nota(s), revisão, sessões, tarefas, link do Notion. Seções de aulas e arquivos entram na F3/F2.
- [ ] `NoteDetail`: depois do seletor de curso, seletor de disciplina (só as do curso escolhido).
- [ ] `Session`: ao iniciar sessão num programa, escolher a disciplina (opcional) → `study_sessions.discipline_id`.
- [ ] `TaskForm`: campo disciplina opcional.

### F2 — Arquivos no R2

**Infra:**
- [ ] `wrangler r2 bucket create atlas-arquivos` + binding `FILES` em `worker/wrangler.toml`.
- [ ] Sem o bucket, o resto funciona (mesma degradação das fotos: metadado fica `uploaded: 0`).

**Worker** (`worker/src/files.ts`):
- [ ] `PUT /api/files/:id?discipline_id=&kind=&name=` — corpo cru, tratado antes do parse de JSON (como o PUT de foto). Tipos: `application/pdf`, `text/vtt`, `text/plain`, `text/markdown`, imagens. Teto 95 MB (413 acima).
- [ ] Chave: `files/<course_id>/<discipline_id>/<id>`; grava `sha256`, `size`, `uploaded=1`.
- [ ] `GET /api/files/:id` — stream do R2 com `Content-Type`, `Content-Disposition: inline; filename*=UTF-8''…` e suporte a **`Range`** (o viewer de PDF pede pedaços).
- [ ] `DELETE /api/files/:id` — apaga objeto + linha.
- [ ] Excluir disciplina apaga os objetos do R2 à mão (a FK derruba o metadado, o bucket não tem FK — mesma lição das fotos).
- [ ] O cookie `atlas_token` já cobre `<iframe>`/`<a>` sem cabeçalho `Authorization` (mesmo mecanismo das fotos).

**Cliente:**
- [ ] `src/lib/files.js` + `uploadFile` em `client.js` (fora do outbox, em série, com a mesma regra de erro das fotos: rede/5xx/429 param o lote, outros 4xx marcam a linha).
- [ ] Seção **Arquivos** no `DisciplineDetail`: agrupado por tipo (Slides, E-book, Legendas, Complementares), tamanho, abrir, baixar, excluir, enviar novo (arrastar e soltar no desktop).
- [ ] **Viewer**: PDF em `<iframe>` (visualizador nativo do navegador); VTT renderizado como **transcrição** com minutagem e busca na página.
- [ ] "Disponível offline" por arquivo (Cache API), opcional.

**Importação do vault** (`scripts/import-vault.mjs`):
- [ ] Percorre `materiais/` e `legendas/` de cada disciplina, calcula sha256, pula o que já existe (índice único `discipline_id + sha256`), sobe em série.
- [ ] Classifica: `slide`/`apoio`/`material N` → slides; `ebook` ou >12 MB → ebook; `.vtt` → legenda; resto → complementar (mesma heurística do `extract_discipline.py`).
- [ ] Quando há duas legendas da mesma parte (`pt-BR` e `pt-x-autogen`), prioriza a `pt-BR` e marca a outra.
- [ ] `--dry` mostra o plano (arquivos, MB, o que seria pulado).

### F3 — Portal: progresso e registro do tempo assistido

**Mudanças no `pos`:**
- [ ] `fia/atlas.py` — cliente mínimo da API do Atlas (User-Agent obrigatório, token do agente via `ATLAS_RUNNER_TOKEN` no `.env`).
- [ ] `python fia_cli.py -p <perfil> publicar-atlas [-d N]` — roda o crawler (como o `relatorio`) e envia disciplinas/aulas/partes a `POST /api/portal/progress`. Só leitura no portal.
- [ ] `python fia_cli.py agente [--perfis fia,pucrs]` — laço:
  1. heartbeat a cada 15 s (`POST /api/portal/heartbeat`);
  2. pega o próximo job na fila (`POST /api/portal/jobs/claim`);
  3. executa: `sync` → `publicar-atlas`; `assistir` → `Watcher` com as opções do job;
  4. envia progresso a cada ping (`POST /api/portal/jobs/:id/progress`), e a resposta traz `cancel_requested`;
  5. ao terminar um `assistir`, roda um `sync` da disciplina para o app refletir o que o portal registrou.
- [ ] `fia/watcher.py`: parâmetros `on_progress(parte, pct, creditado, restante)` e `should_cancel()`, checados entre pings. Cancelar = mesmo caminho do Ctrl+C (salva a posição, retoma depois).
- [ ] `AuthError` vira `status: falhou` com `error: 'sessão do portal expirou — atualize o PUCRS_COOKIE no .env'` (ou `FIA_COOKIE`).
- [ ] Opcional: iniciar o agente no login do Windows (Agendador de Tarefas, `pythonw`).

**Worker** (`worker/src/portal.ts`):
- [ ] `POST /api/portal/progress` (agente) — upsert de `discipline_lessons` por `id = perfil:item_id`, casando a disciplina por `portal_key`.
- [ ] `POST /api/portal/jobs` (app) — cria job; recusa se já houver um `fila`/`rodando` para o mesmo perfil e escopo (409 com mensagem em pt-BR).
- [ ] `GET /api/portal/jobs?active=1` (app) — jobs ativos + últimos 20.
- [ ] `POST /api/portal/jobs/claim` (agente) — pega o mais antigo em `fila` do perfil, **um por vez por perfil** (dois "players" simultâneos na mesma conta).
- [ ] `POST /api/portal/jobs/:id/progress` e `/finish` (agente); `POST /api/portal/jobs/:id/cancel` (app).
- [ ] `POST /api/portal/heartbeat` (agente) → setting `portal_agent_seen_at:<perfil>`.
- [ ] `authorized()` passa a distinguir o `RUNNER_TOKEN`: ele só acessa `/api/portal/*` (agente) e o `APP_ACCESS_TOKEN` não acessa as rotas exclusivas do agente.
- [ ] `wrangler secret put RUNNER_TOKEN`.

**App:**
- [ ] `DisciplineDetail` → seção **Aulas**: cada aula com duração, barra de % registrado (partes expandíveis com docente e posição), link **"Abrir no portal"** e botão **"Registrar"**.
- [ ] Botão no topo: **"Registrar o que falta"** (todas as aulas < 95%).
- [ ] Antes de enfileirar: folha (`Sheet`) com velocidade (1×–3×), `--do-zero`, `--refazer-completas` e a **prévia** (partes, puladas, tempo real estimado). A prévia é calculada no cliente a partir de `discipline_lessons` com as mesmas regras do `Watcher` (pula ≥ 95%, alvo 95–99,9%), então não precisa de ida e volta ao agente.
- [ ] Painel do job ao vivo: aula/parte atual, %, creditado, restante, cancelar. Polling de `GET /api/portal/jobs?active=1` a cada 10 s **só enquanto a tela está aberta e há job ativo**.
- [ ] Indicador do agente: **online** (heartbeat < 60 s) / **offline** (o botão enfileira mesmo assim e avisa que roda quando o PC ligar).
- [ ] Página do programa: **% de vídeo registrado vs. mínimo de 75%** com a lista das disciplinas mais atrasadas; botão **"Atualizar do portal"** (job `sync`).
- [ ] Itens do portal que não são aula (`Assignment`, `Pesquisa`) viram **tarefas** na Agenda com `discipline_id` (uma vez por `item_id`, sem recriar se você apagar).
- [ ] O relatório por parte (`relatorio --detalhado --salvar`) continua sendo o registro para chamado ao suporte; dá para expor um botão "Exportar relatório" (CSV) a partir de `discipline_lessons`.

### F4 — Novas features

Em ordem de retorno sobre o esforço:

1. **Revisão por disciplina.** `review_items.discipline_id` → filtro "Disciplina" na tela Revisão e botão "Revisar esta disciplina" no `DisciplineDetail`. Hoje o filtro por curso é "o MBA inteiro". Histórico de acerto e "onde você mais erra" passam a responder por disciplina.
2. **Busca nas transcrições.** As 308 legendas indexadas numa tabela FTS5 do D1 (`transcript_fts`: file_id, lesson, start_s, text) no momento do upload. Resultado com trecho, minuto e link para a aula ("onde o professor falou de CQRS?"). Aparece na busca de Notas e dentro da disciplina.
3. **Figuras nas notas do Atlas.** O `ingest.py` passa a subir os PNGs das figuras como `files` (`kind: figura`) e troca `{{FIG:…}}` por `![legenda](/api/files/<id>)`. Mesma mudança resolve as imagens de nota que hoje ficam só no Dexie: migrar `note_images` para o R2 → imagens sincronizam entre dispositivos.
4. **Gerar a nota pelo app.** O runbook (extrair → escrever → ingerir → Notion) vira o botão "Gerar nota da disciplina": o Worker lê as legendas do R2 e os slides (PDF enviado direto ao Claude como documento), aplica as regras da seção 3 do runbook e grava a nota vinculada. Substitui o processo manual com subagentes para as disciplinas que faltam.
5. **Perguntar à disciplina.** Chat sobre transcrição + slides de UMA disciplina. Oito horas de aula (~100 mil tokens) cabem no contexto do Haiku sem banco vetorial; com a FTS do item 2, dá para mandar só os trechos relevantes e baratear.
6. **Linha do tempo do programa.** Disciplinas por `period` (Ano/Mês) numa faixa horizontal: concluídas, atual, próximas; previsão de término do programa.
7. **Número vivo no Hub.** "2 disciplinas sem nota", "Governança de dados: 0% registrado", "agente rodando: 34%". Segue a regra do Hub: só o que pede ação hoje ganha o degradê.
8. **Tarefas automáticas.** Assignment e pesquisa de satisfação do portal na Agenda (F3) e, opcionalmente, "gerar nota" como tarefa quando a disciplina termina sem nota.
9. **Horas por disciplina.** Com `study_sessions.discipline_id`, o `CourseDetail` mostra horas estudadas por disciplina e o heatmap filtrável.
10. **Materiais complementares por link.** `files` com `kind: link` (URL externa) para artigos e vídeos citados em aula, sem ocupar o R2.

---

## 6. Rotas novas (resumo)

| Método | Rota | Quem | Fase |
|---|---|---|---|
| GET | `/api/disciplines/bundle` | app | F0 |
| POST | `/api/disciplines` | app (outbox) | F0 |
| PUT | `/api/files/:id` | app / script | F2 |
| GET | `/api/files/:id` | app (`<iframe>`, `<a>`) | F2 |
| DELETE | `/api/files/:id` | app (outbox) | F2 |
| POST | `/api/portal/progress` | agente | F3 |
| POST | `/api/portal/heartbeat` | agente | F3 |
| POST | `/api/portal/jobs` | app | F3 |
| GET | `/api/portal/jobs` | app | F3 |
| POST | `/api/portal/jobs/claim` | agente | F3 |
| POST | `/api/portal/jobs/:id/progress` | agente | F3 |
| POST | `/api/portal/jobs/:id/finish` | agente | F3 |
| POST | `/api/portal/jobs/:id/cancel` | app | F3 |
| GET | `/api/transcripts/search?q=` | app | F4 |

---

## 7. Fluxo do registro de tempo

```
App (celular ou PC)                 Worker + D1                      PC — fia_cli.py agente
───────────────────                 ───────────                      ──────────────────────
"Registrar o que falta"
  └─ prévia (cliente) ─┐
     confirmar ────────┴─► POST /portal/jobs ──► portal_jobs: fila
                                                                     ◄── claim (a cada 15 s)
                                                 status: rodando ──►  Watcher.assistir_aula()
                                                                        ping no portal a cada 30 s
                         GET /portal/jobs ◄──── progress ◄──────────── on_progress()
  painel ao vivo ◄──────                         cancel_requested ──►  should_cancel()
                                                                        salva posição e sai
                                                 status: concluida ◄── finish + sync da disciplina
  aulas atualizadas ◄── bundle ◄─────────────── discipline_lessons
```

---

## 8. Segurança

- Cookie do portal: **só no `.env` local** do `pos`. Nunca vai ao Worker, ao D1 ou ao cliente.
- `RUNNER_TOKEN` (Worker Secret) separado do `APP_ACCESS_TOKEN`, com escopo só em `/api/portal/*`; fica no `.env` do `pos` como `ATLAS_RUNNER_TOKEN`.
- Arquivos: `GET /api/files/:id` exige o mesmo portão de token (cookie `atlas_token` para `<iframe>`). Nada de URL pública do bucket.
- Upload valida tipo e tamanho no Worker, não só no cliente.
- Erros do portal que chegam ao app são só os acionáveis (sessão expirada, disciplina não encontrada); o resto fica no log do agente.

---

## 9. Riscos e pontos de atenção

| Risco | Mitigação |
|---|---|
| Migração 0006 não idempotente | documentar como a 0005; rodar remoto **antes** do deploy |
| Título da pasta do vault truncado/sem acento | usar o `titulo` do frontmatter do `.md` da disciplina |
| Nota com título diferente da disciplina | o seed lista o que não casou; vínculo manual pelo `NoteDetail` |
| Cookie expira no meio de um job | job vai para `falhou` com mensagem clara; retoma da posição salva ao reenfileirar |
| PC desligado | job fica em `fila`; o app mostra "agente offline" |
| Dois jobs na mesma conta | `claim` serializa por perfil; `POST /jobs` recusa duplicado |
| PDF grande no viewer | `Range` no `GET /api/files/:id`; e-book abre em aba nova no celular |
| IndexedDB estourando | bytes só sob demanda (D3); offline é opt-in por arquivo |
| Custo R2 | 524 MB ≈ 5% da cota grátis; operações muito abaixo dos limites |

---

## 10. Checklist de deploy

1. `npm run db:migrate6:remote` (**uma vez**, antes do deploy).
2. `npm run build && npm run worker:deploy`. (O binding `FILES` reusa o bucket `atlas-fotos`; nenhum bucket novo é necessário.)
3. No app: **Configurações → Portal** — ligue FIA e PUCRS aos cursos existentes.
4. `node scripts/vault-import.mjs --dry`, depois sem `--dry`.

Opcional (só para o progresso do portal dentro do app):
5. No `.env` do `pos`, ponha `ATLAS_URL` e `ATLAS_TOKEN` (o **mesmo** `APP_ACCESS_TOKEN` do app — nenhum segredo novo).
6. `python fia_cli.py agente` numa máquina sua; use "Atualizar do portal" no app.

---

## 11. Decisões em aberto

- [ ] **Ordem:** F3 antes de F1/F2 (urgência do mínimo de 75%) ou sequencial?
- [ ] **Arquivos offline:** só sob demanda (recomendado) ou baixar tudo de uma disciplina de uma vez?
- [ ] **Agente:** iniciar manualmente ou no login do Windows?
- [ ] **Legendas autogeradas duplicadas:** subir as duas ou só a `pt-BR`?
