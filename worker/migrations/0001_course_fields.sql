-- Migração: campos de metadados do curso (instituição, link, tipo, etc.).
-- Aplique em bancos D1 já existentes (o schema.sql só cobre tabelas novas):
--   npm run db:migrate          (D1 local)
--   npm run db:migrate:remote   (D1 remoto)
-- SQLite não tem "ADD COLUMN IF NOT EXISTS"; rode UMA vez por banco.

ALTER TABLE courses ADD COLUMN institution    TEXT;
ALTER TABLE courses ADD COLUMN url            TEXT;
ALTER TABLE courses ADD COLUMN kind           TEXT;
ALTER TABLE courses ADD COLUMN instructor     TEXT;
ALTER TABLE courses ADD COLUMN workload_hours INTEGER;
ALTER TABLE courses ADD COLUMN start_date     TEXT;
ALTER TABLE courses ADD COLUMN end_date       TEXT;
ALTER TABLE courses ADD COLUMN status         TEXT NOT NULL DEFAULT 'ativo';
ALTER TABLE courses ADD COLUMN updated_at     TEXT NOT NULL DEFAULT '';

-- Tabela de rate limit (segurança do proxy de IA). Idempotente.
CREATE TABLE IF NOT EXISTS rate_limits (
  key          TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count        INTEGER NOT NULL DEFAULT 0
);
