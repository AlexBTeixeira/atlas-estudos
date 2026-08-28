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

INSERT OR IGNORE INTO gamification (id, xp_total, streak_count, streak_last_day, updated_at)
VALUES (1, 0, 0, NULL, datetime('now'));
