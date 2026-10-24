/**
 * Cobrança inicial de uma proposta aceita: leitura do snapshot ACEITO, criação
 * idempotente da Invoice (e do saldo da entrada), e o "próximo passo" do
 * cliente depois do aceite/assinatura (FIX.12).
 *
 * Idempotência em camadas (nunca só em memória):
 *   1. lock consultivo por proposta + `FOR UPDATE` (quem chama:
 *      `syncProposalInvoice`, em `propostas/repository.ts`);
 *   2. releitura das linhas existentes DENTRO da transação;
 *   3. índices únicos parciais no banco (migration FIX.12) — P2002 vira
 *      "releia a que já existe", nunca erro para o cliente.
 * O `shareToken` nasce no próprio INSERT: não há janela em que a fatura exista
 * sem link, nem `ensure` posterior sujeito a corrida.
 *
 * Este módulo NÃO importa `propostas/repository` nem `cobranca/repository` em
 * tempo de carga (ambos dependem de nós, direta ou indiretamente): o envio de
 * e-mail usa import dinâmico.
 */

import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { getBusinessHours } from "@backend/lib/empresa/repository";
import { logCommercialEvent } from "@backend/lib/comercial/eventos";
import type { SpaceId } from "@backend/lib/spaces/config";
import {
  resolveInitialCharge,
  type AcceptedBillingSnapshot,
  type InitialChargeMoment,
  type InitialChargeResolution,
} from "./initial-charge";
import {
  commercialTermsV2Schema,
  type CommercialTermsV2,
} from "./commercial-terms";
import {
  hasAnyRecurringItem,
  type ProposalDTO,
  type ProposalItem,
} from "./types";

const DEFAULT_TIME_ZONE = "America/Sao_Paulo";

export async function operationTimeZoneSafe(): Promise<string> {
  try {
    return (await getBusinessHours()).timezone || DEFAULT_TIME_ZONE;
  } catch {
    return DEFAULT_TIME_ZONE;
  }
}

type Db = Prisma.TransactionClient | typeof prisma;

/**
 * Snapshot financeiro ACEITO. Fonte: `ProposalVersion` da `acceptedVersion` —
 * o que o cliente viu e aceitou. Só quando essa versão não existe (aceite feito
 * pelo painel, sem `acceptedVersion`) cai na linha da proposta, que a trava de
 * edição pós-aceite mantém congelada.
 */
export async function loadAcceptedBillingSnapshot(
  proposal: Pick<
    ProposalDTO,
    | "id"
    | "tenantId"
    | "acceptedVersion"
    | "items"
    | "discount"
    | "commercialTermsSnapshot"
    | "setupInstallmentCount"
    | "setupInstallmentCadenceMonths"
  >,
  db: Db = prisma,
): Promise<AcceptedBillingSnapshot> {
  if (proposal.acceptedVersion != null) {
    const row = await db.proposalVersion.findFirst({
      where: {
        proposalId: proposal.id,
        tenantId: proposal.tenantId,
        version: proposal.acceptedVersion,
      },
      orderBy: { createdAt: "desc" },
      select: { snapshot: true },
    });
    const snap = row?.snapshot;
    if (snap && typeof snap === "object" && !Array.isArray(snap)) {
      const s = snap as Record<string, unknown>;
      if (Array.isArray(s.items)) {
        const terms =
          s.commercialTermsSnapshot == null
            ? null
            : (commercialTermsV2Schema.safeParse(s.commercialTermsSnapshot)
                .data ?? null);
        return {
          items: s.items as ProposalItem[],
          discountPercent: typeof s.discount === "number" ? s.discount : null,
          commercialTermsSnapshot: terms as CommercialTermsV2 | null,
          // Parcelamento do plano v2 congelado na versão aceita.
          setupInstallmentCount:
            terms && typeof s.setupInstallmentCount === "number"
              ? s.setupInstallmentCount
              : null,
          setupInstallmentCadenceMonths:
            terms && typeof s.setupInstallmentCadenceMonths === "number"
              ? s.setupInstallmentCadenceMonths
              : null,
        };
      }
    }
  }
  return {
    items: proposal.items,
    discountPercent: proposal.discount,
    commercialTermsSnapshot: proposal.commercialTermsSnapshot ?? null,
    setupInstallmentCount: proposal.commercialTermsSnapshot
      ? (proposal.setupInstallmentCount ?? null)
      : null,
    setupInstallmentCadenceMonths: proposal.commercialTermsSnapshot
      ? (proposal.setupInstallmentCadenceMonths ?? null)
      : null,
  };
}

export interface InitialChargeCreation {
  /** Invoices criadas nesta chamada (inicial + saldo). */
  created: number;
  /** Id da fatura inicial criada AGORA (para o e-mail); null se já existia. */
  createdInitialInvoiceId: string | null;
}

/**
 * Cria, dentro da transação do chamador (que já segura o lock da proposta), a
 * Invoice inicial e o saldo da entrada. Só age no `moment` pedido. Proposta que
 * já tem linha SETUP (qualquer estado) não recebe outra: cobre o legado e a
 * fatura cancelada de propósito — cancelar não pode ressuscitar sozinho.
 */
export async function createInitialChargeInvoicesTx(
  tx: Prisma.TransactionClient,
  input: {
    proposal: ProposalDTO;
    space: SpaceId;
    moment: InitialChargeMoment;
    /** Fuso da operação, resolvido ANTES da transação (nenhuma consulta com o
     *  client global dentro dela: com o pool pequeno do CI isso trava). */
    timeZone: string;
    contractId?: string | null;
    userId?: string;
    now?: Date;
  },
): Promise<InitialChargeCreation> {
  const { proposal, space, moment } = input;
  const none: InitialChargeCreation = {
    created: 0,
    createdInitialInvoiceId: null,
  };
  if (!proposal.clientId) return none;

  const snapshot = await loadAcceptedBillingSnapshot(proposal, tx);
  const resolution: InitialChargeResolution = resolveInitialCharge(
    snapshot,
    proposal.paymentMethod,
    {
      now: input.now ?? new Date(),
      timeZone: input.timeZone,
      title: proposal.title,
    },
  );
  if (resolution.kind !== "INITIAL_CHARGE" || resolution.moment !== moment) {
    return none;
  }

  const existing = await tx.invoice.findFirst({
    where: {
      tenantId: proposal.tenantId,
      space,
      proposalId: proposal.id,
      lineType: "SETUP",
      deletedAt: null,
    },
    select: { id: true },
  });
  if (existing) return none;

  const base = {
    tenantId: proposal.tenantId,
    space,
    clientId: proposal.clientId,
    type: "RECEIVABLE" as const,
    recurring: false,
    proposalId: proposal.id,
    contractId: input.contractId ?? null,
    lineType: "SETUP" as const,
    createdById: input.userId ?? null,
  };
  const initial = await tx.invoice.create({
    data: {
      ...base,
      description: resolution.description,
      amount: new Prisma.Decimal(resolution.amountCents).div(100),
      dueDate: resolution.dueAt,
      isInitialCharge: true,
      shareToken: randomUUID(),
    },
    select: { id: true },
  });
  let created = 1;
  for (const followUp of resolution.followUps) {
    await tx.invoice.create({
      data: {
        ...base,
        description: followUp.description,
        amount: new Prisma.Decimal(followUp.amountCents).div(100),
        dueDate: followUp.dueAt,
        isInitialCharge: false,
        shareToken: randomUUID(),
      },
    });
    created++;
  }
  return { created, createdInitialInvoiceId: initial.id };
}

export function isUniqueViolation(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002"
  );
}

/**
 * Envia a cobrança inicial por e-mail — o mesmo `sendChargeEmail`, com a chave
 * de idempotência `billing.charge_issued:<invoiceId>`: aceite, cron e botão do
 * painel nunca mandam dois e-mails da mesma fatura. NUNCA lança: falha de
 * e-mail não desfaz proposta nem fatura; vira `billing.emission_failed` e o
 * reenvio é seguro (cron diário ou botão "Reenviar").
 */
export async function sendInitialChargeEmailSafe(input: {
  invoiceId: string;
  proposalId: string;
  space: SpaceId;
  tenantId: string;
}): Promise<void> {
  try {
    const { sendChargeEmail } = await import(
      "@backend/lib/cobranca/repository"
    );
    await sendChargeEmail(input.invoiceId, { initialCharge: true });
  } catch (err) {
    await logCommercialEvent({
      tenantId: input.tenantId,
      space: input.space,
      type: "billing.emission_failed",
      message:
        "Cobrança inicial criada, mas o e-mail não pôde ser enviado: " +
        ((err as Error).message ?? "erro no envio"),
      invoiceId: input.invoiceId,
      proposalId: input.proposalId,
    });
  }
}

export type NextStepKind = "PAYMENT" | "SIGN_CONTRACT" | "NONE";
export interface NextStep {
  kind: NextStepKind;
  /** Caminho relativo (`/contrato/<token>` ou `/cobranca/<token>`); nunca ids internos. */
  url: string | null;
}

const NONE_STEP: NextStep = { kind: "NONE", url: null };

/** Token da fatura sem corrida: só grava se ainda for nulo e relê o vencedor. */
async function invoiceShareToken(invoiceId: string): Promise<string | null> {
  await prisma.invoice.updateMany({
    where: { id: invoiceId, shareToken: null },
    data: { shareToken: randomUUID() },
  });
  const row = await prisma.invoice.findUnique({
    where: { id: invoiceId },
    select: { shareToken: true },
  });
  return row?.shareToken ?? null;
}

export async function pendingInitialPaymentStep(proposal: {
  id: string;
  tenantId: string;
  space: string;
}): Promise<NextStep> {
  const inv = await prisma.invoice.findFirst({
    where: {
      tenantId: proposal.tenantId,
      space: proposal.space,
      proposalId: proposal.id,
      isInitialCharge: true,
      type: "RECEIVABLE",
      status: "PENDING",
      deletedAt: null,
    },
    orderBy: [{ lineType: "asc" }, { createdAt: "asc" }],
    select: { id: true },
  });
  if (!inv) return NONE_STEP;
  const token = await invoiceShareToken(inv.id);
  return token ? { kind: "PAYMENT", url: `/cobranca/${token}` } : NONE_STEP;
}

/**
 * Próximo passo do cliente depois do aceite (e a qualquer repetição dele):
 * avulso → pagar; recorrente/híbrido → assinar o contrato e, assinado, pagar
 * a cobrança inicial pendente; sem nada a fazer → NONE. Derivado do estado
 * REAL (contrato/fatura), por isso é o mesmo em aceite repetido e refresh.
 */
export async function resolveProposalNextStep(proposal: {
  id: string;
  tenantId: string;
  space: string;
  status: string;
  items: ProposalItem[];
}): Promise<NextStep> {
  if (proposal.status !== "ACCEPTED" && proposal.status !== "COMPLETED") {
    return NONE_STEP;
  }
  if (!hasAnyRecurringItem(proposal.items)) {
    return pendingInitialPaymentStep(proposal);
  }
  const contract = await prisma.contract.findFirst({
    where: {
      tenantId: proposal.tenantId,
      space: proposal.space,
      proposalId: proposal.id,
      deletedAt: null,
      status: { in: ["DRAFT", "SENT", "SIGNED"] },
    },
    orderBy: { createdAt: "desc" },
    select: { status: true, shareToken: true },
  });
  if (!contract) return NONE_STEP;
  if (contract.status === "SIGNED") return pendingInitialPaymentStep(proposal);
  return contract.shareToken
    ? { kind: "SIGN_CONTRACT", url: `/contrato/${contract.shareToken}` }
    : NONE_STEP;
}

/**
 * Cobrança inicial (setup/entrada) já satisfeita? `true` quando a proposta não
 * tem cobrança inicial desse tipo OU ela está PAGA. É o portão da ativação de
 * ContractedService/onboarding do recorrente/híbrido (D4): só nasce depois do
 * pagamento. Decide pelo snapshot aceito (não pela existência da Invoice), para
 * não ativar no intervalo em que a fatura ainda não foi criada. Falha fechada.
 */
export async function initialSetupChargeSatisfied(proposal: {
  id: string;
  tenantId: string;
  space: string;
}): Promise<boolean> {
  try {
    const row = await prisma.proposal.findFirst({
      where: {
        id: proposal.id,
        tenantId: proposal.tenantId,
        space: proposal.space,
        deletedAt: null,
      },
      select: {
        id: true,
        tenantId: true,
        title: true,
        items: true,
        discount: true,
        acceptedVersion: true,
        paymentMethod: true,
        commercialTermsSnapshot: true,
        setupInstallmentCount: true,
        setupInstallmentCadenceMonths: true,
      },
    });
    if (!row) return true;
    const snapshot = await loadAcceptedBillingSnapshot({
      id: row.id,
      tenantId: row.tenantId,
      acceptedVersion: row.acceptedVersion,
      items: Array.isArray(row.items)
        ? (row.items as unknown as ProposalItem[])
        : [],
      discount: row.discount == null ? null : Number(row.discount),
      commercialTermsSnapshot:
        row.commercialTermsSnapshot == null
          ? null
          : (commercialTermsV2Schema.safeParse(row.commercialTermsSnapshot)
              .data ?? null),
      setupInstallmentCount: row.setupInstallmentCount,
      setupInstallmentCadenceMonths: row.setupInstallmentCadenceMonths,
    });
    const resolution = resolveInitialCharge(snapshot, row.paymentMethod, {
      now: new Date(),
      timeZone: await operationTimeZoneSafe(),
      title: row.title,
    });
    if (resolution.kind === "NONE") return true;
    const invoice = await prisma.invoice.findFirst({
      where: {
        tenantId: proposal.tenantId,
        space: proposal.space,
        proposalId: proposal.id,
        lineType: "SETUP",
        isInitialCharge: true,
        deletedAt: null,
        status: { not: "CANCELLED" },
      },
      select: { status: true },
    });
    return invoice?.status === "PAID";
  } catch (err) {
    console.error("[propostas] cobrança inicial não pôde ser avaliada:", err);
    return false;
  }
}

/** Próximo passo depois de assinar um contrato: pagar a cobrança inicial pendente. */
export async function resolveNextStepForContract(contract: {
  proposalId: string | null;
  tenantId: string;
  space: string;
}): Promise<NextStep> {
  if (!contract.proposalId) return NONE_STEP;
  const proposal = await prisma.proposal.findFirst({
    where: {
      id: contract.proposalId,
      tenantId: contract.tenantId,
      space: contract.space,
      deletedAt: null,
    },
    select: {
      id: true,
      tenantId: true,
      space: true,
      status: true,
      items: true,
    },
  });
  if (!proposal) return NONE_STEP;
  return resolveProposalNextStep({
    ...proposal,
    items: Array.isArray(proposal.items)
      ? (proposal.items as unknown as ProposalItem[])
      : [],
  });
}

/**
 * Leitura PURA (sem escrita): proposta avulsa aceita que ficou sem nenhuma
 * cobrança (falha pontual na criação). A página pública usa isto só para pedir
 * o reparo por POST idempotente (o mesmo aceite repetido) — o GET não grava.
 */
export async function initialChargeRepairNeeded(proposal: {
  id: string;
  tenantId: string;
  space: string;
  status: string;
  items: ProposalItem[];
}): Promise<boolean> {
  if (proposal.status !== "ACCEPTED" || hasAnyRecurringItem(proposal.items)) {
    return false;
  }
  const existing = await prisma.invoice.findFirst({
    where: {
      tenantId: proposal.tenantId,
      space: proposal.space,
      proposalId: proposal.id,
      lineType: "SETUP",
      deletedAt: null,
    },
    select: { id: true },
  });
  return !existing;
}
