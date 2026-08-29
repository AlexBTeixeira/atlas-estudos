-- 0005: acompanhantes múltiplos por visita + subtipos de categoria + cidade.
--
--   npm run db:migrate5          (D1 local)
--   npm run db:migrate5:remote   (D1 remoto)
--
-- ATENÇÃO — esta migração NÃO é idempotente. O SQLite não tem
-- `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`, então rodar duas vezes devolve
-- "duplicate column name: <coluna>". Esse erro significa APENAS que ela já foi
-- aplicada: nenhum dado é perdido e nada precisa ser desfeito.
--
-- Ela é puramente ADITIVA: só acrescenta colunas com DEFAULT e cria uma tabela
-- nova. Nenhuma linha é apagada, nenhuma coluna existente muda de tipo ou de
-- conteúdo — o banco de produção continua inteiro depois de rodar.

-- 1) Acompanhantes: de UM para VÁRIOS.
--
-- A coluna `companion` (singular) FICA. Ela passa a guardar o primeiro da lista
-- e existe por dois motivos: os dados já gravados continuam legíveis sem
-- backfill, e um dispositivo com a versão antiga do app instalada continua
-- gravando e lendo algo coerente em vez de quebrar. `companions` é a fonte da
-- verdade quando está preenchida — ver `visitCompanions()` em lib/companions.js.
ALTER TABLE place_visits ADD COLUMN companions TEXT NOT NULL DEFAULT '[]';

-- 2) Subtipo do lugar (sushi dentro de restaurante, confeitaria dentro de café).
-- Guarda o ID do subtipo, não o rótulo: renomear "Doceria" não pode desgarrar
-- os lugares que já apontavam para ele.
ALTER TABLE places ADD COLUMN subtype TEXT NOT NULL DEFAULT '';

-- 3) Cidade do lugar. Só entra no filtro do mapa quando o lugar não tem
-- coordenada (com coordenada, a cidade é deduzida do catálogo em lib/cities.js,
-- que funciona sobre os dados que já existem, sem backfill nenhum).
ALTER TABLE places ADD COLUMN city TEXT NOT NULL DEFAULT '';

-- 4) Subtipos criados à mão.
--
-- Tabela própria — e não texto livre no lugar — porque o subtipo é um
-- vocabulário reutilizável: ele precisa aparecer na lista de sugestões e no
-- filtro ANTES de o segundo lugar usá-lo, e precisa sobreviver à exclusão do
-- único lugar que o usava.
--
-- O id é DETERMINÍSTICO (`categoria--slug`, ver `subtypeId()`): dois
-- dispositivos que criam "Sushi" em Restaurante offline convergem para a MESMA
-- linha no last-write-wins, em vez de virarem dois subtipos iguais.
CREATE TABLE IF NOT EXISTS place_subtypes (
  id         TEXT PRIMARY KEY,
  category   TEXT NOT NULL,               -- a qual categoria este subtipo pertence
  name       TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_place_subtypes_cat ON place_subtypes(category);
CREATE INDEX IF NOT EXISTS idx_places_subtype     ON places(subtype);
