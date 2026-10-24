-- PR 4 — Diagnóstico comercial progressivo: coluna nova, nullable, aditiva.
-- Sem backfill (null = "não iniciado" já é o estado correto pra todo Deal
-- existente) e sem índice (nenhuma consulta filtra pelo conteúdo do JSON).

-- AlterTable
ALTER TABLE "Deal" ADD COLUMN     "commercialDiagnosis" JSONB;
