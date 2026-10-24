/**
 * Backfill do Client dos chamados de espaço DEDICADO (MyFamily).
 *
 * Até 2026-10-01 o chamado de espaço dedicado nascia sem Client (o portal não
 * exige e-mail cadastrado), e as horas dele nunca chegavam ao fechamento
 * mensal. A abertura agora vincula o único Client ativo do espaço
 * (`lib/tickets/dedicated-client.ts`); este script aplica a MESMA regra aos
 * chamados já abertos.
 *
 * Decisões que este script toma, e por quê:
 *
 * - **Mesma regra da abertura.** Só vincula se o espaço tiver EXATAMENTE UM
 *   Client ATIVO. Zero ou dois ou mais: o relatório mostra o espaço sem
 *   cliente-alvo e nada é gravado.
 * - **Nunca reescreve vínculo existente.** Idempotente: só toca chamado com
 *   `clientId IS NULL`; rodar de novo não muda nada.
 * - **Chamado excluído (soft delete) fica como está.** Ele não deve voltar a
 *   ser cobrado por causa de um backfill.
 * - **As Tasks do chamado acompanham.** A abertura já grava o Client também na
 *   Task; aqui só se preenche Task sem Client, nunca se troca um existente.
 * - **Não mexe em fechamento.** As horas passam a aparecer na prévia; um
 *   rascunho já gerado só as recebe com "Recalcular" (finalizado nunca muda).
 *
 * Modos:
 *   --report  (padrão, SÓ LEITURA) — quantos chamados sem Client por espaço.
 *   --apply   grava; exige `--confirm-database=<nome>` batendo com a conexão.
 *
 * Uso:
 *   npx tsx scripts/backfill-ticket-dedicated-client.ts --report
 *   npx tsx scripts/backfill-ticket-dedicated-client.ts --apply --confirm-database=leadforge
 */

import { pathToFileURL } from "url";
import { prisma } from "@backend/lib/prisma";
import { SPACE_IDS, getSpace } from "@backend/lib/spaces/config";
import { resolveDedicatedClientId } from "@backend/lib/tickets/dedicated-client";

export interface ChamadosSemCliente {
  tenantId: string;
  space: string;
  semCliente: number;
  /** Client que receberia os chamados; null = nenhum ou mais de um ativo. */
  clientId: string | null;
}

function dedicatedSpaces(): string[] {
  return SPACE_IDS.filter(
    (space) => getSpace(space).clientScope === "DEDICATED_CLIENT",
  );
}

/**
 * Sem `tenantId`, percorre todo tenant que tem chamado — mesmo critério do
 * backfill de protocolo. Hoje os Tickets são só do `leadforge`.
 */
export async function levantarChamadosSemCliente(
  tenantId?: string,
): Promise<ChamadosSemCliente[]> {
  const tenants = tenantId
    ? [tenantId]
    : (
        await prisma.ticket.findMany({
          distinct: ["tenantId"],
          select: { tenantId: true },
        })
      ).map((t) => t.tenantId);
  const out: ChamadosSemCliente[] = [];
  for (const tenant of tenants) {
    for (const space of dedicatedSpaces()) {
      const [semCliente, clientId] = await Promise.all([
        prisma.ticket.count({
          where: { tenantId: tenant, space, clientId: null, deletedAt: null },
        }),
        resolveDedicatedClientId(prisma, tenant, space),
      ]);
      out.push({ tenantId: tenant, space, semCliente, clientId });
    }
  }
  return out;
}

/** Vincula os chamados sem Client de UM espaço. Devolve o que gravou. */
export async function aplicarClienteDedicado(
  tenantId: string,
  space: string,
): Promise<{ tickets: number; tasks: number }> {
  return prisma.$transaction(async (tx) => {
    const clientId = await resolveDedicatedClientId(tx, tenantId, space);
    if (!clientId) return { tickets: 0, tasks: 0 };
    const ids = (
      await tx.ticket.findMany({
        where: { tenantId, space, clientId: null, deletedAt: null },
        select: { id: true },
      })
    ).map((t) => t.id);
    if (!ids.length) return { tickets: 0, tasks: 0 };

    const tickets = await tx.ticket.updateMany({
      where: { id: { in: ids }, clientId: null },
      data: { clientId },
    });
    const tasks = await tx.task.updateMany({
      where: {
        tenantId,
        space,
        ticketId: { in: ids },
        clientId: null,
        deletedAt: null,
      },
      data: { clientId },
    });
    return { tickets: tickets.count, tasks: tasks.count };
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
    `[cliente-dedicado] modo=${apply ? "apply" : "report"} banco=${alvo ?? "<desconhecido>"}`,
  );

  const levantamento = await levantarChamadosSemCliente();
  for (const r of levantamento) {
    console.log(
      `[cliente-dedicado] tenant=${r.tenantId} espaço=${r.space} sem cliente=${r.semCliente} cliente-alvo=${r.clientId ? "único ativo" : "NENHUM (zero ou mais de um ativo)"}`,
    );
  }

  if (!apply) {
    console.log("[cliente-dedicado] nada gravado (use --apply).");
    return;
  }

  const confirmado = args
    .find((a) => a.startsWith("--confirm-database="))
    ?.slice("--confirm-database=".length)
    .trim();
  if (!confirmado || !alvo || confirmado !== alvo) {
    console.error(
      `[cliente-dedicado] ABORTADO: --apply exige --confirm-database=${alvo ?? "<nome-do-banco>"}.`,
    );
    process.exitCode = 1;
    return;
  }

  for (const r of levantamento) {
    const gravado = await aplicarClienteDedicado(r.tenantId, r.space);
    console.log(
      `[cliente-dedicado] tenant=${r.tenantId} espaço=${r.space} chamados=${gravado.tickets} tarefas=${gravado.tasks}`,
    );
  }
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
