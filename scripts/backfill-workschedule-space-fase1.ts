/**
 * Backfill Fase 8.4 — passo 1 de 2: WorkSchedule passa a ser POR ESPAÇO
 * (userId+space), não mais global por usuário.
 *
 * Este passo só REATRIBUI a linha já existente de cada usuário (ainda com
 * `space: null`) ao primeiro espaço que ele acessa hoje — continua exatamente
 * 1 linha por usuário, então roda com segurança enquanto `WorkSchedule.userId`
 * ainda é `@unique` (schema após a migration `..._workschedule_space_column`,
 * ANTES da migration `..._workschedule_unique_per_space`). A duplicação para
 * os espaços RESTANTES (quando o usuário tem mais de um) é o passo 2
 * (`backfill-workschedule-space-fase2.ts`), que só pode rodar DEPOIS da 2ª
 * migration remover o `@unique` — criar uma 2ª linha pro mesmo userId agora
 * violaria a constraint antiga.
 *
 * Resolução de espaço-alvo:
 * - admin: `User.spaces` é vazio POR DESIGN (vê todos os espaços) — não é
 *   "sem espaço", é "todos". Primeiro elemento de SPACE_IDS.
 * - colaborador: `User.spaces` (filtrado pra valores válidos). Se vazio de
 *   verdade (colaborador sem nenhum espaço liberado), a jornada NÃO é
 *   apagada nem recebe espaço inventado — fica com `space: null` e é
 *   reportada no console pra correção manual (dar acesso ao usuário e rodar
 *   este script de novo — idempotente, só processa `space: null`).
 *
 * Rodar UMA VEZ em produção, depois que a migration aditiva já tiver sido
 * aplicada:
 *   npx tsx scripts/backfill-workschedule-space-fase1.ts
 * Conferir o relatório, aplicar a migration 2 (remove o @unique antigo), e
 * só então rodar a fase 2. Apagar os dois scripts depois de confirmar.
 */
import { PrismaClient } from "@prisma/client";
import { pathToFileURL } from "url";
import { SPACE_IDS, isSpaceId, type SpaceId } from "@backend/lib/spaces/config";

const prisma = new PrismaClient();

function resolveTargetSpaces(role: string, spaces: string[]): SpaceId[] {
  if (role === "admin") return [...SPACE_IDS];
  return spaces.filter(isSpaceId);
}

export async function backfillFase1(): Promise<{
  totalRows: number;
  reassigned: number;
  orphaned: string[];
}> {
  const rows = await prisma.workSchedule.findMany({ where: { space: null } });

  let reassigned = 0;
  const orphaned: string[] = [];

  for (const row of rows) {
    const user = await prisma.user.findUnique({
      where: { id: row.userId },
      select: { role: true, spaces: true, name: true },
    });
    if (!user) {
      orphaned.push(`${row.userId} (usuário não encontrado)`);
      continue;
    }

    const targets = resolveTargetSpaces(user.role, user.spaces);
    if (targets.length === 0) {
      orphaned.push(
        `${row.userId} — ${user.name} (colaborador sem nenhum espaço liberado; jornada preservada com space: null)`,
      );
      continue; // NÃO apaga, NÃO inventa espaço.
    }

    await prisma.workSchedule.update({
      where: { id: row.id },
      data: { space: targets[0] },
    });
    reassigned++;
  }

  return { totalRows: rows.length, reassigned, orphaned };
}

async function main() {
  const result = await backfillFase1();
  console.log(JSON.stringify(result, null, 2));
  if (result.orphaned.length > 0) {
    console.warn(
      `\n${result.orphaned.length} jornada(s) sem espaço válido — não apagadas nem inventadas. Corrija o acesso do usuário e rode este script de novo antes da fase 2.`,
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
