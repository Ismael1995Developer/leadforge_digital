-- Reverte a Feature-021.7. Só use se nenhuma conversa real foi gravada.
DROP TABLE IF EXISTS "SaasChatMessage";
DROP TABLE IF EXISTS "SaasChatThread";
DROP TYPE IF EXISTS "SaasChatDirection";
