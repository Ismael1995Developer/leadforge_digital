/**
 * Backfill Fase 8.4 — passo 2 de 2: duplica a jornada pros espaços RESTANTES
 * de cada usuário que acessa mais de um.
 *
 * Pré-requisito: fase 1 já rodou (toda linha resolvível já tem `space`
 * preenchido) E a migration `..._workschedule_unique_per_space` (que troca
 * `userId @unique` por `@@unique([userId, space])`) já foi aplicada — sem
 * isso, criar uma 2ª linha pro mesmo userId viola a constraint antiga.
 *
 * Pra cada usuário com jornada, olha os espaços que ele acessa hoje
 * (mesma resolução da fase 1: admin = todos, colaborador = User.spaces) e
 * cria uma linha nova — mesma configuração (workDays/workStart/workEnd/
 * breaks/timezone/autoPause/autoCloseAtEnd) — pra cada espaço que ainda não
 * tem jornada própria. Idempotente: só cria o que falta (`skipDuplicates`
 * não se aplica por causa da duplicação de config, então checa explicitamente
 * antes de cada create).
 *
 * Rodar UMA VEZ em produção, depois da fase 1 + migration 2:
 *   npx tsx scripts/backfill-workschedule-space-fase2.ts
 * Apagar os dois scripts (fase 1 e fase 2) depois de confirmar.
 */
import { PrismaClient } from "@prisma/client";
import { pathToFileURL } from "url";
import { SPACE_IDS, isSpaceId, type SpaceId } from "@backend/lib/spaces/config";

const prisma = new PrismaClient();

function resolveTargetSpaces(role: string, spaces: string[]): SpaceId[] {
  if (role === "admin") return [...SPACE_IDS];
  return spaces.filter(isSpaceId);
}

export async function backfillFase2(): Promise<{
  usersChecked: number;
  created: number;
}> {
  // Só usuários que já têm PELO MENOS 1 jornada (a fase 1 gravou o espaço
  // dela) — sem jornada nenhuma, não há o que duplicar; o usuário recebe o
  // default do espaço normalmente quando configurar pela primeira vez.
  const usersWithSchedule = await prisma.workSchedule.findMany({
    where: { space: { not: null } },
    distinct: ["userId"],
    select: { userId: true },
  });

  let created = 0;
  for (const { userId } of usersWithSchedule) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { role: true, spaces: true },
    });
    if (!user) continue;

    const targets = resolveTargetSpaces(user.role, user.spaces);
    if (targets.length <= 1) continue;

    const existing = await prisma.workSchedule.findMany({
      where: { userId },
      select: { space: true },
    });
    const existingSpaces = new Set(existing.map((e) => e.space));
    // Fonte da configuração a duplicar: a primeira linha já existente
    // (gravada pela fase 1), preservando workDays/workStart/etc.
    const source = await prisma.workSchedule.findFirst({ where: { userId } });
    if (!source) continue;

    for (const space of targets as SpaceId[]) {
      if (existingSpaces.has(space)) continue;
      await prisma.workSchedule.create({
        data: {
          userId,
          space,
          workDays: source.workDays,
          workStart: source.workStart,
          workEnd: source.workEnd,
          breaks: source.breaks ?? undefined,
          timezone: source.timezone,
          autoPause: source.autoPause,
          autoCloseAtEnd: source.autoCloseAtEnd,
        },
      });
      created++;
    }
  }

  return { usersChecked: usersWithSchedule.length, created };
}

async function main() {
  const result = await backfillFase2();
  console.log(JSON.stringify(result, null, 2));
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
