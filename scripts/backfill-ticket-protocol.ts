/**
 * Backfill do protocolo/OS dos tickets já existentes.
 *
 * A coluna nasceu aditiva e nulável, então tickets anteriores à migration
 * ficam sem protocolo e a tela cai no `code` ("MF-0001"). Este script atribui
 * `OS-ANO-NNNNNN` a todos eles.
 *
 * Decisões que este script toma, e por quê:
 *
 * - **Ordem por `createdAt`, depois por `id`.** O sequencial precisa ser
 *   determinístico: rodar duas vezes no mesmo banco tem que dar o mesmo
 *   número para o mesmo ticket. `createdAt` sozinho empata (dois tickets no
 *   mesmo milissegundo), e um empate resolvido pela ordem que o Postgres
 *   devolver geraria protocolos diferentes a cada execução.
 * - **Ano do `createdAt`, não o ano corrente.** Um ticket de 2025 recebe
 *   `OS-2025-…`. Carimbar tudo com o ano de hoje destruiria a leitura que o
 *   número existe para dar.
 * - **Nunca reescreve protocolo já atribuído.** Idempotente: só toca linhas
 *   com `protocol IS NULL`, e continua a numeração de onde parou.
 *
 * Modos:
 *   --report  (padrão, SÓ LEITURA) — quantos faltam, por ano.
 *   --apply   grava; exige `--confirm-database=<nome>` batendo com a conexão.
 *
 * Uso:
 *   npx tsx scripts/backfill-ticket-protocol.ts --report
 *   npx tsx scripts/backfill-ticket-protocol.ts --apply --confirm-database=leadforge_test
 */

import { pathToFileURL } from "url";
import { prisma } from "@backend/lib/prisma";
import { formatProtocol } from "@backend/lib/tickets/protocol";

export interface BackfillRelatorio {
  total: number;
  jaTem: number;
  /** Quantos faltam, por ano de abertura. */
  faltamPorAno: Record<number, number>;
}

export async function levantarProtocolos(
  tenantId?: string,
): Promise<BackfillRelatorio> {
  const rows = await prisma.ticket.findMany({
    where: { ...(tenantId ? { tenantId } : {}) },
    select: { protocol: true, createdAt: true },
  });
  const faltamPorAno: Record<number, number> = {};
  let jaTem = 0;
  for (const r of rows) {
    if (r.protocol) {
      jaTem++;
      continue;
    }
    const ano = r.createdAt.getUTCFullYear();
    faltamPorAno[ano] = (faltamPorAno[ano] ?? 0) + 1;
  }
  return { total: rows.length, jaTem, faltamPorAno };
}

/**
 * Atribui protocolo a quem não tem. Devolve quantos foram gravados.
 *
 * Roda dentro de uma transação com o mesmo advisory lock da geração normal,
 * para não colidir com um ticket sendo aberto no meio do backfill.
 */
export async function aplicarProtocolos(tenantId: string): Promise<number> {
  return prisma.$transaction(async (tx) => {
    const semProtocolo = await tx.ticket.findMany({
      where: { tenantId, protocol: null },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true, createdAt: true },
    });
    if (semProtocolo.length === 0) return 0;

    // Maior sequencial já usado em cada ano — o backfill continua dali.
    const anos = [
      ...new Set(semProtocolo.map((t) => t.createdAt.getUTCFullYear())),
    ];
    const proximo = new Map<number, number>();
    for (const ano of anos) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ticket-protocol:${tenantId}:${ano}`})::bigint)`;
      const last = await tx.ticket.findFirst({
        where: { tenantId, protocolYear: ano },
        orderBy: { protocolSeq: "desc" },
        select: { protocolSeq: true },
      });
      proximo.set(ano, (last?.protocolSeq ?? 0) + 1);
    }

    let gravados = 0;
    for (const t of semProtocolo) {
      const ano = t.createdAt.getUTCFullYear();
      const seq = proximo.get(ano)!;
      proximo.set(ano, seq + 1);
      await tx.ticket.update({
        where: { id: t.id },
        data: {
          protocol: formatProtocol(ano, seq),
          protocolYear: ano,
          protocolSeq: seq,
        },
      });
      gravados++;
    }
    return gravados;
  });
}

function bancoAtual(): string | null {
  const url = process.env.DATABASE_URL;
  if (!url) return null;
  try {
    return new URL(url).pathname.replace(/^\//, "") || null;
  } catch {
    return null;
  }
}

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const alvo = bancoAtual();
  console.log(
    `[protocolo] modo=${apply ? "apply" : "report"} banco=${alvo ?? "<desconhecido>"}`,
  );

  const r = await levantarProtocolos();
  console.log(`[protocolo] tickets: ${r.total} | já com protocolo: ${r.jaTem}`);
  for (const [ano, n] of Object.entries(r.faltamPorAno).sort()) {
    console.log(`[protocolo]   faltam em ${ano}: ${n}`);
  }

  if (!apply) {
    console.log("[protocolo] nada gravado (use --apply).");
    return;
  }

  const confirmado = args
    .find((a) => a.startsWith("--confirm-database="))
    ?.slice("--confirm-database=".length)
    .trim();
  if (!confirmado || !alvo || confirmado !== alvo) {
    console.error(
      `[protocolo] ABORTADO: --apply exige --confirm-database=${alvo ?? "<nome-do-banco>"}.`,
    );
    process.exitCode = 1;
    return;
  }

  const tenants = await prisma.ticket.findMany({
    distinct: ["tenantId"],
    select: { tenantId: true },
  });
  let total = 0;
  for (const { tenantId } of tenants) {
    total += await aplicarProtocolos(tenantId);
  }
  console.log(`[protocolo] gravados: ${total}`);
}

const isMainModule =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMainModule) {
  main()
    .catch((e) => {
      console.error(e);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
