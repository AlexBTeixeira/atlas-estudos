-- Migração: tabela de tarefas (datas-limite de provas/trabalhos) + Agenda.
-- Aplique em bancos D1 já existentes (o schema.sql só cobre tabelas novas):
--   npm run db:migrate2          (D1 local)
--   npm run db:migrate2:remote   (D1 remoto)
-- Idempotente (CREATE TABLE/INDEX IF NOT EXISTS) — pode rodar com segurança.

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

CREATE INDEX IF NOT EXISTS idx_tasks_due    ON tasks(due_date);
CREATE INDEX IF NOT EXISTS idx_tasks_course ON tasks(course_id);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
