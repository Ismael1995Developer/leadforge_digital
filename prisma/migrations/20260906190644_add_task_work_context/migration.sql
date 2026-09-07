-- PR12 — classificação explícita de "para quem/qual contexto" é o
-- trabalho de uma Task (INTERNAL | COMMERCIAL | CLIENT_OPERATIONAL),
-- distinta de TaskCategory ("que tipo de trabalho"). Migration
-- estritamente aditiva: novo enum + coluna nullable, sem backfill —
-- dado legado (workContext = NULL) continua uma Task válida e editável
-- (ver auditoria PR12, §17/18).

-- CreateEnum
CREATE TYPE "TaskWorkContext" AS ENUM ('INTERNAL', 'COMMERCIAL', 'CLIENT_OPERATIONAL');

-- AlterTable
ALTER TABLE "Task" ADD COLUMN "workContext" "TaskWorkContext";
