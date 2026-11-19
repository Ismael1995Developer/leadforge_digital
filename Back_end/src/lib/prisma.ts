import { PrismaClient } from "@prisma/client";
import {
  SLOW_QUERY_MS,
  shouldReportSlow,
  sqlTarget,
} from "./observability/slow";

const globalForPrisma = globalThis as unknown as { prisma: PrismaClient };

/**
 * Feature-045.10: consulta acima de `SLOW_QUERY_MS` vira WARN no log técnico,
 * só com tabela + operação (nunca SQL completo nem parâmetros) e no máximo uma
 * vez por minuto por tabela+operação. Desligado nos testes (não suja as
 * contagens de log) e com `SLOW_QUERY_LOG=off`. O logger é importado na hora
 * do aviso: ele grava pelo próprio Prisma (import direto faria ciclo).
 */
function createPrismaClient(): PrismaClient {
  const stdout = (
    process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"]
  ) as ("error" | "warn")[];
  const watchSlow =
    !process.env.VITEST && process.env.SLOW_QUERY_LOG?.trim() !== "off";
  if (!watchSlow) return new PrismaClient({ log: stdout });

  const client = new PrismaClient({
    log: [
      ...stdout.map((level) => ({ emit: "stdout" as const, level })),
      { emit: "event" as const, level: "query" as const },
    ],
  });
  client.$on("query", (event) => {
    if (event.duration < SLOW_QUERY_MS) return;
    const target = sqlTarget(event.query);
    if (!shouldReportSlow(`query:${target}`)) return;
    void import("./observability/logger")
      .then(({ logWarn }) =>
        logWarn({
          scope: "db",
          action: "slow_query",
          message: `Consulta lenta: ${target} levou ${event.duration} ms`,
          metadata: { ms: event.duration, target },
        }),
      )
      .catch(() => {});
  });
  // Mesmo tipo do cliente sem eventos: o resto do código não muda.
  return client as unknown as PrismaClient;
}

export const prisma = globalForPrisma.prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;
