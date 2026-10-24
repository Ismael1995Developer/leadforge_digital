/**
 * Dry-run do fechamento por horas — SOMENTE LEITURA.
 *
 * Compara a regra vigente com a proposta (ver `lib/faturamento-horas/dry-run`)
 * sessão a sessão, por competência. Roda dentro de uma transação
 * `READ ONLY`: o Postgres recusa qualquer escrita. Não emite fechamento nem
 * cobrança e não envia nada.
 *
 * A saída tem dados internos (executor, usuários): NUNCA vai para cliente nem
 * para o repositório. Use `--out` com caminho fora do projeto.
 *
 * Uso:
 *   npx tsx scripts/dry-run-cobranca-horas.ts --tenant=leadforge \
 *     --space=myfamily --from=2026-09-01 --to=2026-10-31 \
 *     --confirm-database=<nome> [--client=<id>] \
 *     [--out=<arquivo.json fora do repositório>]
 *
 * `--confirm-database` precisa bater com o banco da conexão: evita rodar
 * contra o ambiente errado por engano.
 */

import { writeFileSync } from "fs";
import { isAbsolute, relative, resolve } from "path";
import { pathToFileURL } from "url";
import { prisma } from "@backend/lib/prisma";
import { buildDryRun } from "@backend/lib/faturamento-horas/dry-run";
import { resolveBillingPeriod } from "@backend/lib/faturamento-horas/period";

function arg(name: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit?.slice(name.length + 3);
}

const brl = (cents: number) =>
  (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** O relatório tem dado interno: nunca pode ir parar dentro do repositório. */
export function assertOutsideRepository(target: string): void {
  const rel = relative(process.cwd(), resolve(target));
  const inside = rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
  if (inside) {
    throw new Error(
      "--out aponta para dentro do repositório. Use um caminho fora do projeto (o relatório traz dados internos).",
    );
  }
}

async function main() {
  const outEarly = arg("out");
  if (outEarly) assertOutsideRepository(outEarly);
  const tenantId = arg("tenant");
  const space = arg("space");
  const from = arg("from");
  const to = arg("to");
  if (!tenantId || !space || !from || !to) {
    throw new Error("Informe --tenant, --space, --from e --to (AAAA-MM-DD).");
  }
  const [{ current_database: database }] = await prisma.$queryRaw<
    Array<{ current_database: string }>
  >`SELECT current_database()`;
  if (arg("confirm-database") !== database) {
    throw new Error(
      `--confirm-database=${arg("confirm-database") ?? "(ausente)"} não bate com o banco conectado (${database}). Nada foi lido.`,
    );
  }

  const company = await prisma.companyInfo.findUnique({
    where: { tenantId },
    select: { timezone: true },
  });
  const timezone = company?.timezone || "America/Sao_Paulo";
  const period = resolveBillingPeriod(from, to, timezone);

  const report = await prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      return buildDryRun(tx, {
        tenantId,
        space,
        clientId: arg("client"),
        from,
        to,
        periodStart: period.periodStart,
        periodEnd: period.periodEnd,
        timezone,
      });
    },
    { timeout: 120_000 },
  );

  console.log(`Banco: ${database} | ${tenantId}/${space} | ${from}..${to}`);
  console.log(
    `Regra vigente : ${brl(report.totals.currentCents)} (${(report.totals.currentSeconds / 3600).toFixed(2)} h)`,
  );
  console.log(
    `Regra proposta: ${brl(report.totals.proposedCents)} (${(report.totals.proposedSeconds / 3600).toFixed(2)} h)`,
  );
  for (const [month, t] of Object.entries(report.byCompetence).sort()) {
    console.log(
      `  ${month}  projeto atual=${brl(t.PROJECT_TIME.currentCents)} prop=${brl(t.PROJECT_TIME.proposedCents)} | chamado atual=${brl(t.TICKET_TIME.currentCents)} prop=${brl(t.TICKET_TIME.proposedCents)}`,
    );
  }
  for (const e of report.exclusions) {
    console.log(
      `  [${e.side}] fora: ${e.reason} — ${e.count} sessão(ões), ${(e.seconds / 3600).toFixed(2)} h`,
    );
  }
  const a = report.anomalies;
  console.log(
    `Anomalias: HUMAN por agente=${a.humanByAgent.length}, AI sem origem=${a.aiWithoutOrigin.length}, CLOSED sem data=${a.closedTicketWithoutDate.length}, sobreposições=${a.overlaps.length}, em 2+ fechamentos=${a.multiClaimed.length}, sem vínculo=${a.unlinked.count} (${(a.unlinked.seconds / 3600).toFixed(2)} h), sessões antigas incluídas=${a.olderSessionsIncluded.count}, duração≠classificação=${a.durationClassMismatch.length}, classificada sem snapshot=${a.classifiedWithoutSnapshot.length}`,
  );

  const out = arg("out");
  if (out) {
    writeFileSync(out, JSON.stringify(report, null, 2), "utf8");
    console.log(`Relatório completo: ${out}`);
  }
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main()
    .catch((err) => {
      console.error(err instanceof Error ? err.message : err);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
