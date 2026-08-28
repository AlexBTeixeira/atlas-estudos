-- 0004: MyPlaces dentro do Atlas (o segundo app do hub).
--
-- Prefixo `place_` em tudo porque o banco passa a ser compartilhado por dois
-- apps: o Atlas já tem `notes` e `achievements`, e sem espaço de nomes a
-- conquista "Explorador" de Lugares colidiria com a de Estudos.
--
-- Visitas e fotos são TABELAS, e não JSON dentro do lugar, porque a
-- sincronização é last-write-wins por linha: aninhadas, uma visita registrada
-- no celular e outra no PC virariam uma só.
--
-- Idempotente (CREATE TABLE IF NOT EXISTS) — pode rodar em banco já existente.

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
  companion    TEXT,                                -- alone | family | friends | partner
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
