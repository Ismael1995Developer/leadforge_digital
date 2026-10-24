-- ============================================================================
-- Auditoria técnica (2026-10-22) — logos em SVG — SOMENTE LEITURA
--
-- Como rodar (quem opera o banco, no banco que quiser inventariar):
--   psql "<conexão>" -v ON_ERROR_STOP=1 -f Back_end/database/sql/auditoria-logos-svg.sql
--
-- Garantias:
--   * A transação é READ ONLY: o Postgres RECUSA qualquer escrita.
--   * Só ids internos, estados, datas e contagens. Nenhum nome, e-mail,
--     telefone, descrição de lançamento nem conteúdo de imagem.
--   * Nada aqui limpa, corrige ou apaga dado. Decidir o que fazer com o
--     resultado é do dono.
-- ============================================================================
BEGIN READ ONLY;

-- Q01 — FIX.2: logos de clientes (faixa de credibilidade do site) em SVG.
-- `.svg` no caminho do arquivo = conteúdo potencialmente ativo servido na
-- origem do painel. Só ids e datas.
SELECT l."id", l."tenantId", l."space", l."active", l."createdAt", l."updatedAt"
  FROM "ClientLogo" l
 WHERE lower(l."logoPath") LIKE '%.svg'
 ORDER BY l."createdAt";

-- Q02 — FIX.2: logos de Space (SpaceBrand) gravados como SVG em data URI.
SELECT b."id", b."tenantId", b."space", b."updatedAt"
  FROM "SpaceBrand" b
 WHERE b."logoData" ILIKE 'data:image/svg%'
 ORDER BY b."updatedAt";

ROLLBACK;
