-- 0006: disciplinas dos programas, arquivos no R2 e a fila do agente do portal.
--
--   npm run db:migrate6          (D1 local)
--   npm run db:migrate6:remote   (D1 remoto)
--
-- ATENÇÃO — como a 0005, esta migração NÃO é idempotente: termina com
-- `ALTER TABLE ... ADD COLUMN`, que o SQLite não tem em versão IF NOT EXISTS.
-- Rodar duas vezes devolve "duplicate column name: discipline_id" — o que
-- significa só que ela já foi aplicada. Nada é apagado nem convertido.
--
-- Rode ANTES de `worker:deploy`: o Worker novo grava `discipline_id` em notas,
-- tarefas, sessões e itens de revisão, e num banco sem a coluna todo upsert
-- desses registros seria recusado.
--
-- Nenhuma tabela nova cria CURSO. Disciplina sempre aponta para um curso que
-- já existe (FK + checagem explícita no Worker); o programa (FIA, PUCRS)
-- continua sendo o curso de sempre.

-- Disciplina de um programa. `portal_key` = '<perfil>:<número>' (ex.: 'pucrs:7')
-- é o que casa a disciplina com o que o agente lê do portal.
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
  kind             TEXT NOT NULL,                        -- sync (leitura do portal)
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
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_jobs_status ON portal_jobs(status, profile);
CREATE INDEX IF NOT EXISTS idx_jobs_created ON portal_jobs(created_at);

-- Vínculo opcional com a disciplina. Sem FK de propósito: excluir uma
-- disciplina solta as notas (o Worker zera o campo) em vez de apagá-las.
ALTER TABLE notes          ADD COLUMN discipline_id TEXT;
ALTER TABLE tasks          ADD COLUMN discipline_id TEXT;
ALTER TABLE study_sessions ADD COLUMN discipline_id TEXT;
ALTER TABLE review_items   ADD COLUMN discipline_id TEXT;
