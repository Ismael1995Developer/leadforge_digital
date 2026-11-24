-- Feature-058.3 — comunicado também por e-mail (autorizado pelo dono em
-- 2026-11-24). Aditiva: uma coluna com padrão falso; comunicados existentes
-- seguem só na central.
ALTER TABLE "SaasBroadcast" ADD COLUMN "sendEmail" BOOLEAN NOT NULL DEFAULT false;
