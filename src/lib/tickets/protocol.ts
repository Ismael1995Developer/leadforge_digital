/**
 * Protocolo/OS do ticket — o número que o solicitante cita.
 *
 * `Ticket.code` ("MF-0001") continua sendo a identidade INTERNA, sequencial
 * por espaço. O protocolo é outra coisa: sequencial por TENANT e ANO, no
 * formato `OS-2026-000123`, pensado para ser lido em voz alta ao telefone e
 * colado num e-mail. Os dois convivem — nenhum substitui o outro.
 *
 * Por que por tenant e não por espaço: quem liga não sabe em qual espaço o
 * ticket foi aberto, e dois espaços gerando "OS-2026-000001" no mesmo ano
 * tornariam o número ambíguo justamente na hora em que ele é usado.
 *
 * Por que reinicia a cada ano: seis dígitos duram ~1 milhão de tickets por
 * ano, e o ano no meio do número dá contexto sem consulta.
 */

import type { Prisma, PrismaClient } from "@prisma/client";

/** Quantos dígitos o sequencial ocupa. 6 → "000123". */
const SEQ_DIGITS = 6;

/** Formata a partir das partes já resolvidas. Puro, testável sozinho. */
export function formatProtocol(year: number, seq: number): string {
  return `OS-${year}-${String(seq).padStart(SEQ_DIGITS, "0")}`;
}

/**
 * Lê um protocolo de volta para as partes. Devolve `null` para qualquer coisa
 * que não seja exatamente o formato — nunca "quase certo".
 */
export function parseProtocol(
  value: string,
): { year: number; seq: number } | null {
  const m = /^OS-(\d{4})-(\d{6,})$/.exec(value.trim().toUpperCase());
  if (!m) return null;
  const year = Number(m[1]);
  const seq = Number(m[2]);
  if (!Number.isInteger(year) || !Number.isInteger(seq) || seq < 1) return null;
  return { year, seq };
}

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * Próximo protocolo do tenant/ano, sob lock.
 *
 * O `max(seq) + 1` só é seguro com o advisory lock — mesmo idioma já usado
 * para `Ticket.number` neste módulo. Sem ele, duas aberturas simultâneas leem
 * o mesmo máximo e a unique `(tenantId, protocolYear, protocolSeq)` derruba
 * uma das duas, transformando concorrência normal em erro para o solicitante.
 *
 * DEVE ser chamada dentro de uma transação: o lock é `xact`, então ele só
 * vale enquanto ela durar.
 */
export async function nextProtocol(
  tx: Db,
  tenantId: string,
  now: Date = new Date(),
): Promise<{ protocol: string; protocolYear: number; protocolSeq: number }> {
  const year = now.getUTCFullYear();
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ticket-protocol:${tenantId}:${year}`})::bigint)`;

  const last = await tx.ticket.findFirst({
    where: { tenantId, protocolYear: year },
    orderBy: { protocolSeq: "desc" },
    select: { protocolSeq: true },
  });
  const seq = (last?.protocolSeq ?? 0) + 1;
  return {
    protocol: formatProtocol(year, seq),
    protocolYear: year,
    protocolSeq: seq,
  };
}

/**
 * O que mostrar ao solicitante. Ticket anterior ao backfill não tem
 * protocolo; cair no `code` é melhor que mostrar vazio, e é o que mantém a
 * compatibilidade com e-mails já enviados.
 */
export function displayProtocol(ticket: {
  protocol?: string | null;
  code: string;
}): string {
  return ticket.protocol ?? ticket.code;
}
