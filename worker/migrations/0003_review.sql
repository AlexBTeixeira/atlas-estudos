-- Migração: revisão espaçada (questões objetivas + flashcards) com agendamento
-- por desempenho. Aplique em bancos D1 já existentes:
--   npm run db:migrate3          (D1 local)
--   npm run db:migrate3:remote   (D1 remoto)
-- Idempotente (CREATE TABLE/INDEX IF NOT EXISTS) — pode rodar com segurança.

-- Questão e flashcard vivem na MESMA tabela: o estado de agendamento é idêntico
-- nos dois (ver src/lib/srs.js); `kind` é o que separa a apresentação.
CREATE TABLE IF NOT EXISTS review_items (
  id               TEXT PRIMARY KEY,
  note_id          TEXT REFERENCES notes(id) ON DELETE CASCADE,  -- nasce de uma nota
  course_id        TEXT,                                          -- desnormalizado p/ filtrar sem join
  kind             TEXT NOT NULL DEFAULT 'flashcard',             -- question | flashcard
  front            TEXT NOT NULL,                                 -- enunciado / frente
  back             TEXT,                                          -- explicação / verso
  options          TEXT NOT NULL DEFAULT '[]',                    -- JSON: alternativas (só question)
  answer_index     INTEGER,                                       -- índice da correta (só question)
  source           TEXT,                                          -- 'ia' | 'manual'
  -- Estado do agendamento (SM-2 adaptado)
  due_date         TEXT,                                          -- 'YYYY-MM-DD' (dia local SP)
  interval_days    INTEGER NOT NULL DEFAULT 0,
  ease             REAL    NOT NULL DEFAULT 2.5,
  reps             INTEGER NOT NULL DEFAULT 0,
  lapses           INTEGER NOT NULL DEFAULT 0,                    -- quantas vezes errou
  last_grade       INTEGER,                                       -- 0 errei | 1 difícil | 2 médio | 3 fácil
  last_reviewed_at TEXT,
  state            TEXT NOT NULL DEFAULT 'new',                   -- new | learning | review
  suspended        INTEGER NOT NULL DEFAULT 0,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL DEFAULT ''
);

-- Append-only: uma linha por resposta. Alimenta a meta diária de minutos e o
-- histórico de acertos. Sem FK para o item de propósito — o log sobrevive à
-- exclusão da nota/item que o originou.
CREATE TABLE IF NOT EXISTS review_logs (
  id        TEXT PRIMARY KEY,
  item_id   TEXT NOT NULL,
  note_id   TEXT,
  course_id TEXT,
  kind      TEXT,
  grade     INTEGER NOT NULL,           -- 0..3
  correct   INTEGER,                    -- 1/0 nas questões; NULL nos flashcards
  seconds   INTEGER NOT NULL DEFAULT 0, -- tempo gasto no item (alimenta a meta em minutos)
  day       TEXT NOT NULL,              -- 'YYYY-MM-DD' local SP
  rated_at  TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_review_items_due    ON review_items(due_date);
CREATE INDEX IF NOT EXISTS idx_review_items_note   ON review_items(note_id);
CREATE INDEX IF NOT EXISTS idx_review_items_course ON review_items(course_id);
CREATE INDEX IF NOT EXISTS idx_review_logs_day     ON review_logs(day);
CREATE INDEX IF NOT EXISTS idx_review_logs_item    ON review_logs(item_id);
