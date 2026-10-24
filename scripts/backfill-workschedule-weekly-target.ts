/**
 * Backfill Fase 9.2 — deriva `WorkSchedule.weeklyTargetMinutes` (meta
 * semanal, minutos) de linhas ainda sem valor, a partir da GRADE DIÁRIA já
 * configurada (workDays × janela menos breaks), reaproveitando
 * `deriveWeeklyTargetMinutesFromGrid` (lib/usuarios/schedule.ts — mesma
 * lógica usada pela sugestão da UI, sem duplicar).
 *
 * Seguro por construção: só toca linhas com `weeklyTargetMinutes: null`;
 * quando a grade não permite derivar sem inventar (sem dia de trabalho,
 * horário inválido/invertido, breaks tomando o expediente inteiro), a linha
 * é reportada e NADA é gravado — nunca chuta um valor.
 *
 * Rodar UMA VEZ em produção, depois que este deploy já tiver aplicado a
 * coluna nova (o entrypoint sincroniza o schema sozinho — mudança aditiva,
 * sem risco):
 *   npx tsx scripts/backfill-workschedule-weekly-target.ts
 * Idempotente — seguro rodar de novo (só processa o que ainda está null).
 */
import { PrismaClient } from "@prisma/client";
import { pathToFileURL } from "url";
import { deriveWeeklyTargetMinutesFromGrid } from "@backend/lib/usuarios/schedule";
import type { WorkBreak } from "@backend/lib/usuarios/types";

const prisma = new PrismaClient();

export async function backfillWeeklyTarget(): Promise<{
  totalRows: number;
  derived: number;
  skipped: string[];
}> {
  const rows = await prisma.workSchedule.findMany({
    where: { weeklyTargetMinutes: null },
    select: {
      id: true,
      userId: true,
      workDays: true,
      workStart: true,
      workEnd: true,
      breaks: true,
    },
  });

  let derived = 0;
  const skipped: string[] = [];

  for (const row of rows) {
    const weeklyTargetMinutes = deriveWeeklyTargetMinutesFromGrid({
      workDays: row.workDays,
      workStart: row.workStart,
      workEnd: row.workEnd,
      breaks: Array.isArray(row.breaks)
        ? (row.breaks as unknown as WorkBreak[])
        : [],
    });

    if (weeklyTargetMinutes == null) {
      skipped.push(
        `${row.id} (userId ${row.userId}) — grade não permite derivar`,
      );
      continue;
    }

    await prisma.workSchedule.update({
      where: { id: row.id },
      data: { weeklyTargetMinutes },
    });
    derived++;
  }

  return { totalRows: rows.length, derived, skipped };
}

async function main() {
  const result = await backfillWeeklyTarget();
  console.log(JSON.stringify(result, null, 2));
  if (result.skipped.length > 0) {
    console.warn(
      `\n${result.skipped.length} jornada(s) sem meta semanal derivável — nada inventado; configure manualmente pelo painel se desejar.`,
    );
  }
}

const isMainModule =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMainModule) {
  main()
    .catch((e) => {
      console.error(e);
      process.exit(1);
    })
    .finally(() => prisma.$disconnect());
}
