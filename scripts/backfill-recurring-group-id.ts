/**
 * Backfill único: liga as ocorrências recorrentes já existentes (criadas
 * antes de Invoice.recurringGroupId existir) na mesma série. Sem um id de
 * série gravado na época, usa um agrupamento heurístico — (tenantId, space,
 * category, type, clientId, amount) — e, dentro de cada grupo, separa por
 * proximidade de createdAt (gap > 1h começa um cluster novo): as ocorrências
 * de uma mesma série nascem juntas em lote (materializeThroughYearEnd),
 * então clusters de createdAt muito espaçados são quase certamente séries
 * DIFERENTES que só coincidem em categoria+valor. Idempotente: só afeta
 * linhas com recurringGroupId ainda nulo.
 *
 * Rodar UMA VEZ em produção, depois que este deploy já tiver aplicado a
 * coluna nova (o entrypoint sincroniza o schema sozinho — mudança aditiva,
 * sem risco). Ex.: `docker exec frontcode npx tsx scripts/backfill-recurring-group-id.ts`.
 * Depois de confirmar que rodou certo, apagar este arquivo (não faz mais
 * sentido existir — cada série nova já nasce com o id certo).
 */
import { PrismaClient } from "@prisma/client";
import { randomUUID } from "crypto";

const prisma = new PrismaClient();
const CLUSTER_GAP_MS = 60 * 60 * 1000;

async function main() {
  const rows = await prisma.invoice.findMany({
    where: { recurring: true, recurringGroupId: null },
    select: {
      id: true,
      tenantId: true,
      space: true,
      category: true,
      type: true,
      clientId: true,
      amount: true,
      createdAt: true,
    },
    orderBy: { createdAt: "asc" },
  });

  const buckets = new Map<string, typeof rows>();
  for (const r of rows) {
    const key = [
      r.tenantId,
      r.space,
      r.category ?? "",
      r.type,
      r.clientId ?? "",
      r.amount.toString(),
    ].join("|");
    const list = buckets.get(key);
    if (list) list.push(r);
    else buckets.set(key, [r]);
  }

  let groups = 0;
  let updated = 0;
  for (const list of buckets.values()) {
    let clusterStart = 0;
    for (let i = 1; i <= list.length; i++) {
      const atBoundary =
        i === list.length ||
        list[i].createdAt.getTime() - list[i - 1].createdAt.getTime() >
          CLUSTER_GAP_MS;
      if (!atBoundary) continue;
      const cluster = list.slice(clusterStart, i);
      const groupId = randomUUID();
      await prisma.invoice.updateMany({
        where: { id: { in: cluster.map((c) => c.id) } },
        data: { recurringGroupId: groupId },
      });
      groups++;
      updated += cluster.length;
      clusterStart = i;
    }
  }

  console.log(JSON.stringify({ totalRows: rows.length, groups, updated }));
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
