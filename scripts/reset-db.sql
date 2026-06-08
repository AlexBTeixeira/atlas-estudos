-- Reset de DADOS do Atlas Estudos. Mantém o schema e a tabela `settings` (tema etc.).
-- Apaga cursos, metas, sessões, notas, conquistas e contadores; zera a gamificação.
--   npm run db:reset           (D1 local)
--   npm run db:reset:remote    (D1 remoto / produção)

DELETE FROM study_sessions;
DELETE FROM notes;
DELETE FROM goals;
DELETE FROM achievements;
-- tasks pode não existir em bancos antigos (criada na migração 0002): guarda antes de limpar.
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY, course_id TEXT, title TEXT NOT NULL, notes TEXT, kind TEXT,
  due_date TEXT, priority TEXT NOT NULL DEFAULT 'media', status TEXT NOT NULL DEFAULT 'pending',
  completed_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT ''
);
DELETE FROM tasks;
DELETE FROM courses;

-- rate_limits pode não existir em bancos antigos: garante antes de limpar.
CREATE TABLE IF NOT EXISTS rate_limits (
  key          TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count        INTEGER NOT NULL DEFAULT 0
);
DELETE FROM rate_limits;

-- Gamificação volta ao zero (singleton id=1).
INSERT OR IGNORE INTO gamification (id, xp_total, streak_count, streak_last_day, updated_at)
VALUES (1, 0, 0, NULL, datetime('now'));
UPDATE gamification SET xp_total = 0, streak_count = 0, streak_last_day = NULL, updated_at = datetime('now') WHERE id = 1;
