-- Meta semanal de horas por colaborador+espaço (Fase 9.2) — minutos inteiros,
-- independente da grade diária. Aditiva e nullable: nenhuma linha existente
-- muda de comportamento até alguém configurar a meta pelo painel ou até o
-- backfill (scripts/backfill-workschedule-weekly-target.ts) derivar um valor
-- com segurança a partir da grade atual — nunca inventa carga horária.

-- AlterTable
ALTER TABLE "WorkSchedule" ADD COLUMN     "weeklyTargetMinutes" INTEGER;
