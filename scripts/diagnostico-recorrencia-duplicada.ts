/**
 * Diagnóstico de meses com mais de um título numa série recorrente (Bug-051).
 * SOMENTE LEITURA: roda numa transação `READ ONLY` (o Postgres recusa escrita)
 * e NÃO existe opção de aplicar. Qualquer limpeza é outra etapa, com aprovação
 * do dono.
 *
 * Lista, por série e mês: id, origem (`serie` × `avulso`), status e qual
 * ficaria. Nunca imprime descrição, valor, cliente nem categoria.
 *
 * Também aponta a série cuja última ocorrência está cancelada: o motor não
 * continua cauda cancelada, então ela não gera o ano seguinte.
 *
 * Uso:
 *   npx tsx scripts/diagnostico-recorrencia-duplicada.ts --tenant=leadforge \
 *     --space=<espaco> --from=2027-01-01 --to=2027-12-31 \
 *     --confirm-database=<nome>
 */

import { pathToFileURL } from "url";
import type { Invoice, Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import {
  isEquivalentStandalone,
  isSeriesRow,
  monthIndex,
} from "@backend/lib/financeiro/recurrence-coverage";

export interface DuplicateTitle {
  id: string;
  origin: "serie" | "avulso";
  status: string;
  createdAt: string;
  suggestion: "fica" | "sobra" | "decidir";
}

export interface DuplicateMonth {
  seriesId: string;
  month: string;
  titles: DuplicateTitle[];
}

export interface DuplicateReport {
  months: DuplicateMonth[];
  /** Séries cuja última ocorrência viva no banco está cancelada. */
  endedByCancelledTail: string[];
}

/**
 * Qual ficaria: havendo um só título não cancelado, é ele (foi a escolha de
 * alguém). Com dois ou mais vivos não há escolha segura: "decidir".
 */
function suggestion(row: Invoice, alive: number): DuplicateTitle["suggestion"] {
  if (row.status === "CANCELLED") return "sobra";
  return alive === 1 ? "fica" : "decidir";
}

export async function findRecurringDuplicates(
  db: Prisma.TransactionClient,
  input: { tenantId: string; space: string; from: Date; to: Date },
): Promise<DuplicateReport> {
  const scope = {
    tenantId: input.tenantId,
    space: input.space,
    deletedAt: null,
    recurrenceManagedBy: null,
  };
  const rows = await db.invoice.findMany({
    where: { ...scope, dueDate: { gte: input.from, lte: input.to } },
    orderBy: [{ dueDate: "asc" }, { createdAt: "asc" }, { id: "asc" }],
  });
  const series = new Map<string, Invoice[]>();
  for (const row of rows) {
    if (!row.recurringGroupId) continue;
    const list = series.get(row.recurringGroupId) ?? [];
    list.push(row);
    series.set(row.recurringGroupId, list);
  }

  const months: DuplicateMonth[] = [];
  for (const [seriesId, own] of series) {
    for (const index of new Set(own.map((r) => monthIndex(r.dueDate)))) {
      const ref = own.find((r) => monthIndex(r.dueDate) === index)!;
      const titles = rows.filter(
        (r) =>
          monthIndex(r.dueDate) === index &&
          r.type === ref.type &&
          (isSeriesRow(ref, r) ||
            // O avulso cancelado também interessa aqui: é uma das sobras.
            isEquivalentStandalone(ref, { ...r, status: "PENDING" })),
      );
      if (titles.length < 2) continue;
      const alive = titles.filter((r) => r.status !== "CANCELLED").length;
      months.push({
        seriesId,
        month: ref.dueDate.toISOString().slice(0, 7),
        titles: titles.map((r) => ({
          id: r.id,
          origin: isSeriesRow(ref, r) ? "serie" : "avulso",
          status: r.status,
          createdAt: r.createdAt.toISOString(),
          suggestion: suggestion(r, alive),
        })),
      });
    }
  }

  const endedByCancelledTail: string[] = [];
  for (const seriesId of series.keys()) {
    const tail = await db.invoice.findFirst({
      where: { ...scope, recurringGroupId: seriesId },
      orderBy: [{ dueDate: "desc" }, { createdAt: "desc" }],
      select: { status: true },
    });
    if (tail?.status === "CANCELLED") endedByCancelledTail.push(seriesId);
  }
  return { months, endedByCancelledTail };
}

function arg(name: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit?.slice(name.length + 3);
}

async function main() {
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
      `--confirm-database não bate com o banco conectado (${database}). Nada foi lido.`,
    );
  }
  const report = await prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      return findRecurringDuplicates(tx, {
        tenantId,
        space,
        from: new Date(`${from}T00:00:00.000Z`),
        to: new Date(`${to}T23:59:59.999Z`),
      });
    },
    { timeout: 60_000 },
  );

  for (const m of report.months) {
    console.log(`\n${m.month}  série ${m.seriesId}`);
    for (const t of m.titles) {
      console.log(
        `  ${t.id}  ${t.origin.padEnd(6)}  ${t.status.padEnd(9)}  criado ${t.createdAt}  ${t.suggestion}`,
      );
    }
  }
  const all = report.months.flatMap((m) => m.titles);
  const count = (s: DuplicateTitle["suggestion"], o?: string) =>
    all.filter((t) => t.suggestion === s && (!o || t.origin === o)).length;
  console.log(
    `\nMeses com mais de um título: ${report.months.length} | ficam: ${count("fica")} | sobras: ${count("sobra")} (série ${count("sobra", "serie")}, avulso ${count("sobra", "avulso")}) | a decidir: ${count("decidir")}`,
  );
  console.log(
    `Séries que não continuam (última ocorrência cancelada): ${report.endedByCancelledTail.join(", ") || "nenhuma"}`,
  );
  console.log("Somente leitura: nada foi alterado.");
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
