-- Pessoa ou agente de IA (decisão do proprietário, 2026-10-02). Aditiva:
-- toda conta existente vira HUMAN pelo default, sem backfill.
-- CreateEnum
CREATE TYPE "UserKind" AS ENUM ('HUMAN', 'AI');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "kind" "UserKind" NOT NULL DEFAULT 'HUMAN';
