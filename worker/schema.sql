-- Atlas Estudos — schema canônico D1 (SQLite no edge). ESPEC §3.
-- Rode: wrangler d1 execute atlas-estudos --file=worker/schema.sql

CREATE TABLE IF NOT EXISTS courses (
  id               TEXT PRIMARY KEY,
  name             TEXT NOT NULL,
  shape            TEXT NOT NULL DEFAULT 'dot',
  notion_parent_id TEXT,
  -- Metadados do curso (todos opcionais).
  institution      TEXT,                  -- instituição (ex.: USP, FGV, Alura)
  url              TEXT,                  -- link do curso
  kind             TEXT,                  -- graduacao | pos | mba | mestrado | doutorado | extensao | livre | certificacao | bootcamp | disciplina | outro
  instructor       TEXT,                  -- professor(a)
  workload_hours   INTEGER,              -- carga horária prevista (h)
  start_date       TEXT,                  -- início (YYYY-MM-DD)
  end_date         TEXT,                  -- conclusão prevista (YYYY-MM-DD)
  status           TEXT NOT NULL DEFAULT 'ativo', -- ativo | pausado | concluido
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL DEFAULT '',
  archived         INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS goals (
  id          TEXT PRIMARY KEY,
  course_id   TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL,            -- 'minutes_per_week' | 'sessions_per_week'
  target      INTEGER NOT NULL,
  active      INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS study_sessions (
  id            TEXT PRIMARY KEY,
  course_id     TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  status        TEXT NOT NULL,          -- 'running' | 'paused' | 'completed'
  started_at    TEXT NOT NULL,
  ended_at      TEXT,
  focus_seconds INTEGER NOT NULL DEFAULT 0,
  note_id       TEXT REFERENCES notes(id),
  discipline_id TEXT,                   -- 0006: disciplina (opcional)
  created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notes (
  id             TEXT PRIMARY KEY,
  course_id      TEXT REFERENCES courses(id),
  title          TEXT NOT NULL DEFAULT 'Sem título',
  original_text  TEXT NOT NULL DEFAULT '',
  enriched_text  TEXT,
  tags           TEXT NOT NULL DEFAULT '[]',
  notion_page_id TEXT,
  notion_url     TEXT,
  discipline_id  TEXT,                 -- 0006: disciplina (opcional)
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tasks (
  id            TEXT PRIMARY KEY,
  course_id     TEXT REFERENCES courses(id),   -- opcional: tarefa pode ser geral
  title         TEXT NOT NULL,
  notes         TEXT,                            -- descrição opcional
  kind          TEXT,                            -- prova | trabalho | entrega | leitura | exercicios | outro
  due_date      TEXT,                            -- 'YYYY-MM-DD' (dia local SP); opcional
  priority      TEXT NOT NULL DEFAULT 'media',   -- baixa | media | alta
  status        TEXT NOT NULL DEFAULT 'pending', -- pending | done
  completed_at  TEXT,
  discipline_id TEXT,                            -- 0006: disciplina (opcional)
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL DEFAULT ''
);

-- Revisão espaçada: questão objetiva E flashcard na mesma tabela (o estado de
-- agendamento é idêntico nos dois — ver src/lib/srs.js); `kind` separa a apresentação.
CREATE TABLE IF NOT EXISTS review_items (
  id               TEXT PRIMARY KEY,
  note_id          TEXT REFERENCES notes(id) ON DELETE CASCADE,
  course_id        TEXT,                                          -- desnormalizado p/ filtrar sem join
  kind             TEXT NOT NULL DEFAULT 'flashcard',             -- question | flashcard
  front            TEXT NOT NULL,                                 -- enunciado / frente
  back             TEXT,                                          -- explicação / verso
  options          TEXT NOT NULL DEFAULT '[]',                    -- JSON: alternativas (só question)
  answer_index     INTEGER,                                       -- índice da correta (só question)
  source           TEXT,                                          -- 'ia' | 'manual'
  due_date         TEXT,                                          -- 'YYYY-MM-DD' (dia local SP)
  interval_days    INTEGER NOT NULL DEFAULT 0,
  ease             REAL    NOT NULL DEFAULT 2.5,
  reps             INTEGER NOT NULL DEFAULT 0,
  lapses           INTEGER NOT NULL DEFAULT 0,
  last_grade       INTEGER,                                       -- 0 errei | 1 difícil | 2 médio | 3 fácil
  last_reviewed_at TEXT,
  state            TEXT NOT NULL DEFAULT 'new',                   -- new | learning | review
  suspended        INTEGER NOT NULL DEFAULT 0,
  discipline_id    TEXT,                                          -- 0006: desnormalizado da nota
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL DEFAULT ''
);

-- Append-only: uma linha por resposta (alimenta a meta diária de minutos).
CREATE TABLE IF NOT EXISTS review_logs (
  id        TEXT PRIMARY KEY,
  item_id   TEXT NOT NULL,
  note_id   TEXT,
  course_id TEXT,
  kind      TEXT,
  grade     INTEGER NOT NULL,
  correct   INTEGER,
  seconds   INTEGER NOT NULL DEFAULT 0,
  day       TEXT NOT NULL,
  rated_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS gamification (
  id              INTEGER PRIMARY KEY CHECK (id = 1),
  xp_total        INTEGER NOT NULL DEFAULT 0,
  streak_count    INTEGER NOT NULL DEFAULT 0,
  streak_last_day TEXT,
  updated_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS achievements (
  id          TEXT PRIMARY KEY,
  unlocked_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Rate limit de janela fixa (proteção de custo do proxy de IA). Limpo periodicamente.
CREATE TABLE IF NOT EXISTS rate_limits (
  key          TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count        INTEGER NOT NULL DEFAULT 0
);

-- Índices: o D1 cobra por linhas escaneadas (ESPEC §3). Mantém o uso pessoal no free tier.
CREATE INDEX IF NOT EXISTS idx_sessions_course ON study_sessions(course_id);
CREATE INDEX IF NOT EXISTS idx_sessions_ended  ON study_sessions(ended_at);
CREATE INDEX IF NOT EXISTS idx_notes_course    ON notes(course_id);
CREATE INDEX IF NOT EXISTS idx_notes_updated   ON notes(updated_at);
CREATE INDEX IF NOT EXISTS idx_goals_course    ON goals(course_id);
CREATE INDEX IF NOT EXISTS idx_tasks_due        ON tasks(due_date);
CREATE INDEX IF NOT EXISTS idx_tasks_course     ON tasks(course_id);
CREATE INDEX IF NOT EXISTS idx_tasks_status     ON tasks(status);
CREATE INDEX IF NOT EXISTS idx_review_items_due    ON review_items(due_date);
CREATE INDEX IF NOT EXISTS idx_review_items_note   ON review_items(note_id);
CREATE INDEX IF NOT EXISTS idx_review_items_course ON review_items(course_id);
CREATE INDEX IF NOT EXISTS idx_review_logs_day     ON review_logs(day);
CREATE INDEX IF NOT EXISTS idx_review_logs_item    ON review_logs(item_id);

-- ============================================================================
-- Lugares (MyPlaces) — o segundo app do hub. Detalhes e justificativas em
-- worker/migrations/0004_places.sql; aqui fica a versão para banco novo.
-- ============================================================================

CREATE TABLE IF NOT EXISTS places (
  id                    TEXT PRIMARY KEY,
  name                  TEXT NOT NULL,
  category              TEXT NOT NULL DEFAULT 'other',
  address               TEXT NOT NULL DEFAULT '',
  lat                   REAL,
  lng                   REAL,
  notes                 TEXT NOT NULL DEFAULT '',
  -- Nota DERIVADA da média das visitas avaliadas; guardada aqui para ordenar e
  -- filtrar sem varrer place_visits a cada consulta.
  rating                REAL NOT NULL DEFAULT 0,
  tags                  TEXT NOT NULL DEFAULT '[]',   -- JSON string, nunca NULL
  is_favorite           INTEGER NOT NULL DEFAULT 0,
  status                TEXT NOT NULL DEFAULT 'visited', -- 'visited' | 'wishlist'
  -- Subtipo dentro da categoria (sushi em restaurante, confeitaria em cafe).
  -- Guarda o ID, nao o rotulo: renomear o subtipo nao pode desgarrar os lugares.
  subtype               TEXT NOT NULL DEFAULT '',
  -- Cidade. So e consultada quando o lugar nao tem coordenada; com coordenada,
  -- o filtro do mapa deduz a cidade pelo catalogo (src/places/lib/cities.js).
  city                  TEXT NOT NULL DEFAULT '',
  cover_photo_id        TEXT,
  is_permanently_closed INTEGER NOT NULL DEFAULT 0,
  closed_at             TEXT,
  created_at            TEXT NOT NULL,
  updated_at            TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS place_visits (
  id           TEXT PRIMARY KEY,
  place_id     TEXT NOT NULL REFERENCES places(id) ON DELETE CASCADE,
  date         TEXT NOT NULL,
  rating       INTEGER NOT NULL DEFAULT 0,
  comment      TEXT NOT NULL DEFAULT '',
  -- `companion` (singular) e o PRIMEIRO da lista, mantido para os dados antigos
  -- continuarem legiveis sem backfill e para um dispositivo com a versao antiga
  -- do app ainda gravar algo coerente. A fonte da verdade e `companions`.
  companion    TEXT,                                -- alone | family | friends | partner
  companions   TEXT NOT NULL DEFAULT '[]',          -- JSON: varios acompanhantes na mesma ida
  poa_em_dobro INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);

-- Só METADADO. Os bytes vivem no R2, na chave `places/<place_id>/<id>`.
CREATE TABLE IF NOT EXISTS place_photos (
  id           TEXT PRIMARY KEY,
  place_id     TEXT NOT NULL REFERENCES places(id) ON DELETE CASCADE,
  visit_id     TEXT,                                -- NULL = foto do lugar, não de uma ida
  content_type TEXT NOT NULL DEFAULT 'image/jpeg',
  bytes        INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS place_lists (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  emoji       TEXT NOT NULL DEFAULT '⭐',
  place_ids   TEXT NOT NULL DEFAULT '[]',           -- JSON string: a lista é dona da relação
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS place_categories (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  icon        TEXT NOT NULL DEFAULT 'star',
  color_light TEXT NOT NULL DEFAULT '#0d0d0f',
  color_dark  TEXT NOT NULL DEFAULT '#f5f5f4',
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

-- Subtipos criados a mao. Tabela propria (e nao texto livre no lugar) porque o
-- subtipo e um vocabulario reutilizavel: precisa aparecer na sugestao e no
-- filtro antes de um segundo lugar usa-lo, e sobreviver a exclusao do unico
-- lugar que o usava. O id e deterministico (`categoria--slug`) para dois
-- dispositivos offline convergirem na mesma linha em vez de duplicarem.
CREATE TABLE IF NOT EXISTS place_subtypes (
  id         TEXT PRIMARY KEY,
  category   TEXT NOT NULL,
  name       TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS place_achievements (
  id          TEXT PRIMARY KEY,
  unlocked_at TEXT NOT NULL
);

-- Cache de geocodificação COMPARTILHADO entre dispositivos: o Nominatim pede
-- no máximo uma requisição por segundo, e importar uma planilha de 200 linhas
-- de dois aparelhos diferentes não pode custar 400 chamadas.
CREATE TABLE IF NOT EXISTS place_geocode_cache (
  q          TEXT PRIMARY KEY,   -- endereço normalizado (minúsculas, espaços colapsados)
  lat        REAL,
  lng        REAL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_place_visits_place ON place_visits(place_id);
CREATE INDEX IF NOT EXISTS idx_place_visits_date  ON place_visits(date);
CREATE INDEX IF NOT EXISTS idx_place_photos_place ON place_photos(place_id);
CREATE INDEX IF NOT EXISTS idx_place_photos_visit ON place_photos(visit_id);
CREATE INDEX IF NOT EXISTS idx_places_category    ON places(category);
CREATE INDEX IF NOT EXISTS idx_places_status      ON places(status);
CREATE INDEX IF NOT EXISTS idx_places_updated     ON places(updated_at);
CREATE INDEX IF NOT EXISTS idx_places_subtype     ON places(subtype);
CREATE INDEX IF NOT EXISTS idx_place_subtypes_cat ON place_subtypes(category);

-- ---------------------------------------------------------------- 0006
-- Disciplinas, arquivos (R2) e a fila do agente do portal. Ver worker/migrations/0006.
CREATE TABLE IF NOT EXISTS disciplines (
  id              TEXT PRIMARY KEY,
  course_id       TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  number          INTEGER,
  title           TEXT NOT NULL,
  professor       TEXT,
  period          TEXT,                                  -- 'YYYY-MM'
  status          TEXT NOT NULL DEFAULT 'pendente',      -- pendente | cursando | concluida
  portal_key      TEXT,
  notion_page_id  TEXT,
  notion_url      TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_disciplines_course ON disciplines(course_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_disciplines_portal ON disciplines(portal_key) WHERE portal_key IS NOT NULL;

-- Itens do portal (aulas, e-books, assignments…). Espelho do crawler: quem
-- escreve é SÓ o agente, então não há last-write-wins aqui — a última leitura
-- do portal é a verdade.
CREATE TABLE IF NOT EXISTS discipline_lessons (
  id              TEXT PRIMARY KEY,                      -- '<perfil>:<item_id>'
  discipline_id   TEXT NOT NULL REFERENCES disciplines(id) ON DELETE CASCADE,
  item_id         TEXT NOT NULL,
  position        INTEGER NOT NULL DEFAULT 0,
  title           TEXT NOT NULL,
  kind            TEXT NOT NULL DEFAULT 'Aula',
  duration_s      INTEGER,
  registered_s    INTEGER,
  parts           TEXT NOT NULL DEFAULT '[]',            -- JSON [{parte_id,titulo,docente,duracao_s,posicao_s}]
  synced_at       TEXT,
  updated_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lessons_discipline ON discipline_lessons(discipline_id);

-- Arquivo no R2 (bucket FILES). O D1 guarda só o metadado.
CREATE TABLE IF NOT EXISTS files (
  id              TEXT PRIMARY KEY,
  course_id       TEXT REFERENCES courses(id) ON DELETE CASCADE,
  discipline_id   TEXT REFERENCES disciplines(id) ON DELETE CASCADE,
  name            TEXT NOT NULL,
  kind            TEXT NOT NULL DEFAULT 'outro',         -- slides | ebook | legenda | complementar | figura | outro
  mime            TEXT NOT NULL,
  size            INTEGER NOT NULL DEFAULT 0,
  sha256          TEXT,
  r2_key          TEXT NOT NULL,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_files_discipline ON files(discipline_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_files_sha ON files(discipline_id, sha256) WHERE sha256 IS NOT NULL;

-- Máquinas que rodam `python fia_cli.py agente`. Pode haver várias: cada uma
-- se identifica por um id próprio (gerado e guardado no .env do pos).
CREATE TABLE IF NOT EXISTS portal_agents (
  id              TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  profiles        TEXT NOT NULL DEFAULT '[]',            -- JSON: perfis que esta máquina atende
  version         TEXT,
  current_job_id  TEXT,
  last_seen_at    TEXT NOT NULL,
  created_at      TEXT NOT NULL
);

-- Fila app → agentes.
CREATE TABLE IF NOT EXISTS portal_jobs (
  id               TEXT PRIMARY KEY,
  profile          TEXT NOT NULL,                        -- fia | pucrs
  kind             TEXT NOT NULL,                        -- sync (ler o portal) | assistir (registrar tempo)
  discipline_id    TEXT,
  lesson_item_id   TEXT,
  options          TEXT NOT NULL DEFAULT '{}',
  target_agent_id  TEXT,                                 -- NULL = qualquer máquina
  agent_id         TEXT,                                 -- quem pegou
  status           TEXT NOT NULL DEFAULT 'fila',         -- fila | rodando | concluida | falhou | cancelada
  cancel_requested INTEGER NOT NULL DEFAULT 0,
  attempts         INTEGER NOT NULL DEFAULT 0,
  progress         TEXT NOT NULL DEFAULT '{}',
  log_tail         TEXT NOT NULL DEFAULT '',
  error            TEXT,
  heartbeat_at     TEXT,
  started_at       TEXT,
  finished_at      TEXT,
  run_after        TEXT,                                 -- 0007: agendada (NULL = assim que houver vez)
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_jobs_status ON portal_jobs(status, profile);
CREATE INDEX IF NOT EXISTS idx_jobs_created ON portal_jobs(created_at);

INSERT OR IGNORE INTO gamification (id, xp_total, streak_count, streak_last_day, updated_at)
VALUES (1, 0, 0, NULL, datetime('now'));
