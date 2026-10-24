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
import type { Prisma, TicketApprovalSupersededReason } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import type { ApprovalEscalationSnapshot } from "./approval-snapshot";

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
  input: {
    ticketId: string;
    createdById?: string | null;
    now?: Date;
    /**
     * Para QUEM este link foi emitido, e em que posição (1=principal,
     * 2=secundário). `undefined`/`null` nos dois é o caso legado: sem
     * aprovador configurado, o próprio solicitante decide, e não existe
     * "principal/secundário" a distinguir.
     */
    approverEmail?: string | null;
    approverOrder?: number | null;
    /**
     * Os termos do encaminhamento congelados NESTE instante — só para o
     * principal (`approverOrder = 1`). É o ÚNICO lugar do projeto que escreve
     * essas colunas, e o faz no INSERT: nenhum `update` as toca, então elas
     * nunca mudam depois de gravadas.
     */
    escalationSnapshot?: Readonly<ApprovalEscalationSnapshot>;
  },
): Promise<string> {
  const token = crypto.randomBytes(32).toString("hex");
  const now = input.now ?? new Date();
  await tx.ticketApprovalToken.create({
    data: {
      ticketId: input.ticketId,
      tokenHash: hashApprovalToken(token),
      expiresAt: new Date(now.getTime() + TTL_MS),
      createdById: input.createdById ?? null,
      approverEmail: input.approverEmail ?? null,
      approverOrder: input.approverOrder ?? null,
      ...(input.escalationSnapshot
        ? {
            escalationSnapshotAt: input.escalationSnapshot.takenAt,
            snapshotResponseHours: input.escalationSnapshot.responseHours,
            snapshotBusinessHoursOnly:
              input.escalationSnapshot.businessHoursOnly,
            snapshotSecondaryEmail: input.escalationSnapshot.secondaryEmail,
            escalationDueAt: input.escalationSnapshot.dueAt,
          }
        : {}),
    },
  });
  return token;
}

export type ApprovalTokenState =
  | "VALID"
  | "NOT_FOUND"
  | "EXPIRED"
  | "ALREADY_USED"
  /** Deixou de valer sem resposta (ex.: o chamado virou gratuito). */
  | "SUPERSEDED";

interface TokenRow {
  ticketId: string;
  expiresAt: Date;
  usedAt: Date | null;
  supersededAt: Date | null;
  approverEmail: string | null;
}

const TOKEN_ROW_SELECT = {
  ticketId: true,
  expiresAt: true,
  usedAt: true,
  supersededAt: true,
  approverEmail: true,
} as const;

/**
 * Estado de um token lido do banco. Resposta vem antes de superação: um link
 * que o solicitante respondeu continua "já respondido" para sempre.
 */
function tokenState(row: TokenRow, now: Date): ApprovalTokenState {
  if (row.usedAt) return "ALREADY_USED";
  if (row.supersededAt) return "SUPERSEDED";
  if (row.expiresAt.getTime() <= now.getTime()) return "EXPIRED";
  return "VALID";
}

export interface ApprovalTokenLookup {
  state: ApprovalTokenState;
  ticketId: string | null;
  /** Para QUEM este link foi emitido — vai para `Ticket.decidedByApproverEmail`. */
  approverEmail: string | null;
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
    select: TOKEN_ROW_SELECT,
  });
  if (!row) return { state: "NOT_FOUND", ticketId: null, approverEmail: null };
  return {
    state: tokenState(row, new Date()),
    ticketId: row.ticketId,
    approverEmail: row.approverEmail,
  };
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
    select: TOKEN_ROW_SELECT,
  });
  if (!row) return { state: "NOT_FOUND", ticketId: null, approverEmail: null };
  const state = tokenState(row, now);
  if (state !== "VALID")
    return { state, ticketId: row.ticketId, approverEmail: row.approverEmail };

  // `supersededAt: null` no WHERE fecha a corrida com a superação: se o
  // vínculo com projeto superou o link entre a leitura e esta escrita, o
  // clique não aprova cobrança nenhuma.
  const claimed = await tx.ticketApprovalToken.updateMany({
    where: { tokenHash, usedAt: null, supersededAt: null },
    data: { usedAt: now },
  });
  if (claimed.count === 0) {
    // Corrida perdida — relê para dizer ao solicitante o que de fato houve.
    const fresh = await tx.ticketApprovalToken.findUnique({
      where: { tokenHash },
      select: TOKEN_ROW_SELECT,
    });
    return {
      state: fresh ? tokenState(fresh, now) : "NOT_FOUND",
      ticketId: row.ticketId,
      approverEmail: row.approverEmail,
    };
  }
  return {
    state: "VALID",
    ticketId: row.ticketId,
    approverEmail: row.approverEmail,
  };
}

/**
 * Supera os links de aprovação ainda sem resposta de um chamado.
 *
 * NÃO apaga nada: a linha fica com emissão, validade e o motivo da
 * superação — é a prova de que a cobrança chegou a ser pedida. Só deixa de
 * decidir. Link já respondido não é tocado: resposta dada é histórico.
 *
 * Deve rodar ANTES de alterar o chamado na mesma transação — mesma ordem de
 * locks de `consumeApprovalToken` (token → chamado), para as duas nunca se
 * travarem mutuamente.
 */
export async function supersedeOpenApprovalTokens(
  tx: Prisma.TransactionClient,
  input: {
    ticketId: string;
    reason: TicketApprovalSupersededReason;
    now?: Date;
  },
): Promise<number> {
  const result = await tx.ticketApprovalToken.updateMany({
    where: { ticketId: input.ticketId, usedAt: null, supersededAt: null },
    data: {
      supersededAt: input.now ?? new Date(),
      supersededReason: input.reason,
    },
  });
  return result.count;
}

/**
 * Marca como NÃO MAIS APLICÁVEIS as respostas já dadas pelo solicitante
 * (aprovou ou recusou) de um chamado cuja cobrança deixou de existir.
 *
 * A resposta não é reescrita: `usedAt` continua preenchido — o link segue
 * inutilizável e "já respondido" — e o `triageState` do chamado continua
 * dizendo O QUE ele respondeu. Uma recusa nunca vira aprovação; ela só deixa
 * de ser a razão de a execução estar travada.
 */
export async function supersedeAnsweredApprovalTokens(
  tx: Prisma.TransactionClient,
  input: {
    ticketId: string;
    reason: TicketApprovalSupersededReason;
    now?: Date;
  },
): Promise<number> {
  const result = await tx.ticketApprovalToken.updateMany({
    where: {
      ticketId: input.ticketId,
      usedAt: { not: null },
      supersededAt: null,
    },
    data: {
      supersededAt: input.now ?? new Date(),
      supersededReason: input.reason,
    },
  });
  return result.count;
}
