-- Reverte a Feature-019.8. Só use se nenhum pedido real foi gravado.
DROP TABLE IF EXISTS "SaasSupportRequest";
DROP TYPE IF EXISTS "SaasSupportCategory";
