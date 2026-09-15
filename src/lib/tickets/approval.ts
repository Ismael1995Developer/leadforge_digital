/**
 * Aprovação externa de chamado acima do limite de exposição.
 *
 * Mesmo desenho de `lib/auth/reset.ts` (PasswordResetToken), pelos mesmos
 * motivos: o token forte existe SÓ no e-mail do solicitante; o banco guarda
 * apenas o SHA-256. Um dump do banco não permite aprovar cobrança no lugar
 * de ninguém.
 *
 * O consumo é single-use e atômico (compare-and-swap em `usedAt`), então dois
 * cliques no mesmo link não viram duas decisões.
 */

import crypto from "crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

/**
 * Validade do link. 14 dias: prazo comercial confortável para alguém
 * responder um orçamento sem deixar um aprovador válido esquecido por meses
 * numa caixa de entrada.
 */
const TTL_MS = 14 * 24 * 60 * 60 * 1000;

export function hashApprovalToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

/**
 * Cria o token do chamado e devolve o valor CRU — que só deve viajar para o
 * e-mail do solicitante e nunca ser persistido nem logado.
 *
 * Recebe o client da transação: o token precisa nascer junto da mudança de
 * estado do chamado, senão existe um instante em que o chamado espera
 * aprovação sem link que a conceda.
 */
export async function createApprovalToken(
  tx: Prisma.TransactionClient,
  input: { ticketId: string; createdById?: string | null; now?: Date },
): Promise<string> {
  const token = crypto.randomBytes(32).toString("hex");
  const now = input.now ?? new Date();
  await tx.ticketApprovalToken.create({
    data: {
      ticketId: input.ticketId,
      tokenHash: hashApprovalToken(token),
      expiresAt: new Date(now.getTime() + TTL_MS),
      createdById: input.createdById ?? null,
    },
  });
  return token;
}

export type ApprovalTokenState =
  | "VALID"
  | "NOT_FOUND"
  | "EXPIRED"
  | "ALREADY_USED";

export interface ApprovalTokenLookup {
  state: ApprovalTokenState;
  ticketId: string | null;
}

/**
 * Consulta sem consumir — para a tela que pergunta "aprovar ou rejeitar?"
 * antes de o solicitante decidir. Não altera nada.
 */
export async function peekApprovalToken(
  token: string,
): Promise<ApprovalTokenLookup> {
  const row = await prisma.ticketApprovalToken.findUnique({
    where: { tokenHash: hashApprovalToken(token) },
    select: { ticketId: true, expiresAt: true, usedAt: true },
  });
  if (!row) return { state: "NOT_FOUND", ticketId: null };
  if (row.usedAt) return { state: "ALREADY_USED", ticketId: row.ticketId };
  if (row.expiresAt.getTime() <= Date.now()) {
    return { state: "EXPIRED", ticketId: row.ticketId };
  }
  return { state: "VALID", ticketId: row.ticketId };
}

/**
 * Consome o token de forma atômica. O `updateMany` com `usedAt: null` no
 * WHERE é um compare-and-swap: só UMA chamada concorrente consegue marcar,
 * as demais veem `count === 0` e recebem ALREADY_USED. Sem isso, dois
 * cliques simultâneos decidiriam duas vezes.
 *
 * Devolve `ticketId` apenas quando o consumo de fato aconteceu — é o sinal
 * de que quem chamou tem o direito de aplicar a decisão.
 */
export async function consumeApprovalToken(
  tx: Prisma.TransactionClient,
  token: string,
  now: Date = new Date(),
): Promise<ApprovalTokenLookup> {
  const tokenHash = hashApprovalToken(token);
  const row = await tx.ticketApprovalToken.findUnique({
    where: { tokenHash },
    select: { ticketId: true, expiresAt: true, usedAt: true },
  });
  if (!row) return { state: "NOT_FOUND", ticketId: null };
  if (row.usedAt) return { state: "ALREADY_USED", ticketId: row.ticketId };
  if (row.expiresAt.getTime() <= now.getTime()) {
    return { state: "EXPIRED", ticketId: row.ticketId };
  }

  const claimed = await tx.ticketApprovalToken.updateMany({
    where: { tokenHash, usedAt: null },
    data: { usedAt: now },
  });
  if (claimed.count === 0) {
    // Alguém consumiu entre a leitura e a escrita — corrida perdida.
    return { state: "ALREADY_USED", ticketId: row.ticketId };
  }
  return { state: "VALID", ticketId: row.ticketId };
}
