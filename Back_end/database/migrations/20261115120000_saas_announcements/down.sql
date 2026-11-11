-- Reverte a Feature-019.6. Só use se nenhum anúncio real foi gravado.
DROP TABLE IF EXISTS "SaasAnnouncementDismissal";
DROP TABLE IF EXISTS "SaasAnnouncement";
DROP TYPE IF EXISTS "SaasAnnouncementStatus";
DROP TYPE IF EXISTS "SaasAnnouncementFormat";
DROP TYPE IF EXISTS "SaasAnnouncementKind";
