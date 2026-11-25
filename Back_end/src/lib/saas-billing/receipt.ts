/**
 * Recibo comercial de pagamento SaaS (Feature-060).
 *
 * - Um recibo por cobrança paga (`SaasReceipt.chargeId` único), só inserção:
 *   o snapshot é congelado na emissão e nunca muda.
 * - O estado "estornado" NÃO fica no snapshot: é derivado da cobrança e dos
 *   estornos confirmados na hora de renderizar (`receiptStatusOf`).
 * - O PDF é gerado sob demanda a partir do snapshot, nunca gravado em disco.
 * - NÃO é documento fiscal: não substitui a NFS-e e não declara validade
 *   fiscal. O comprovante do pagamento continua sendo o do provedor; o recibo
 *   só traz a referência da transação.
 */

import type { Prisma, PrismaClient } from "@prisma/client";
import { getCompanyInfo } from "../empresa/repository";
import {
  renderDocumentPdf,
  type DocumentPdfSection,
} from "../relatorios/report-pdf";
import { loadPackageLabels } from "../saas-catalog/package-labels";
import { billingBrand, brl } from "./format";
import { isAdjustmentLine } from "./adjustments";
import { SAAS_PAYMENT_METHOD_LABEL } from "./payment-method";
import { saasTransaction } from "./transaction";
import type { ChargeLine } from "./types";

type Db = PrismaClient | Prisma.TransactionClient;

/** Cobranças que já foram pagas (mesmo que depois estornadas). */
const PAID_ONCE = new Set([
  "paid",
  "refunded",
  "partially_refunded",
  "charged_back",
]);

export const RECEIPT_DISCLAIMER =
  "Recibo comercial de pagamento. Não é documento fiscal e não substitui a Nota Fiscal de Serviço eletrônica (NFS-e). O comprovante do pagamento é o emitido pelo provedor de pagamentos.";

// ---------------------------------------------------------------------------
// Parte pura
// ---------------------------------------------------------------------------

export interface ReceiptSnapshot {
  version: 1;
  issuer: {
    name: string;
    document: string;
    address: string;
    email: string;
    phone: string;
  };
  payer: { organizationName: string; holderName: string };
  product: { key: string; name: string };
  plan: { code: string; label: string; cycle: string };
  /** Valores em centavos, como cobrados: bruto, abatimentos e pago. */
  amounts: {
    grossCents: number;
    discountCents: number;
    creditCents: number;
    paidCents: number;
    currency: string;
  };
  lines: Array<{ description: string; amountCents: number }>;
  paidAt: string;
  period: { start: string; end: string };
  transaction: { reference: string | null; method: string | null };
}

export type ReceiptStatus =
  | { kind: "paid" }
  | { kind: "partially_refunded"; refundedCents: number }
  | { kind: "refunded"; refundedCents: number }
  | { kind: "charged_back" };

/** `REC-AAAA-NNNNNN`. */
export function formatReceiptNumber(year: number, seq: number): string {
  return `REC-${year}-${String(seq).padStart(6, "0")}`;
}

/** Bruto = linhas positivas; abatimentos = linhas `discount.*` e `credit.*`. */
export function splitChargeLines(lines: readonly ChargeLine[]) {
  let gross = 0;
  let discount = 0;
  let credit = 0;
  for (const line of lines) {
    if (!isAdjustmentLine(line.code)) {
      gross += line.amountCents;
    } else if (line.code.startsWith("discount.")) {
      discount += -line.amountCents;
    } else {
      credit += -line.amountCents;
    }
  }
  return { grossCents: gross, discountCents: discount, creditCents: credit };
}

/** Estado de pagamento para exibir, derivado do que o banco diz agora. */
export function receiptStatusOf(input: {
  chargeStatus: string;
  amountCents: number;
  refundedCents: number;
}): ReceiptStatus {
  if (input.chargeStatus === "charged_back") return { kind: "charged_back" };
  if (
    input.chargeStatus === "refunded" ||
    (input.refundedCents > 0 && input.refundedCents >= input.amountCents)
  ) {
    return {
      kind: "refunded",
      refundedCents: input.refundedCents || input.amountCents,
    };
  }
  if (input.chargeStatus === "partially_refunded" || input.refundedCents > 0) {
    return { kind: "partially_refunded", refundedCents: input.refundedCents };
  }
  return { kind: "paid" };
}

function statusLabel(status: ReceiptStatus): string {
  switch (status.kind) {
    case "paid":
      return "Pago";
    case "partially_refunded":
      return `Estornado parcialmente (${brl(status.refundedCents)})`;
    case "refunded":
      return "ESTORNADO";
    case "charged_back":
      return "Contestado pelo pagador (chargeback)";
  }
}

const dayFmt = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: "America/Sao_Paulo",
});
const fmtDay = (iso: string) => dayFmt.format(new Date(iso));

/** PDF do recibo a partir do snapshot + estado atual. Sem I/O. */
export async function renderReceiptPdf(input: {
  number: string;
  issuedAt: Date;
  snapshot: ReceiptSnapshot;
  status: ReceiptStatus;
}): Promise<Uint8Array> {
  const { snapshot: s, status } = input;
  const issuerLine = [s.issuer.document, s.issuer.address]
    .filter(Boolean)
    .join(" · ");

  const sections: DocumentPdfSection[] = [
    {
      type: "table",
      title: "Pagamento",
      columns: ["Campo", "Informação"],
      rows: [
        ["Situação", statusLabel(status)],
        ...(status.kind === "refunded" || status.kind === "partially_refunded"
          ? [["Valor estornado", brl(status.refundedCents)]]
          : []),
        ["Produto", s.product.name],
        ["Plano", `${s.plan.label} (${s.plan.cycle})`],
        ["Data do pagamento", fmtDay(s.paidAt)],
        [
          "Período coberto",
          `${fmtDay(s.period.start)} a ${fmtDay(s.period.end)}`,
        ],
        ...(s.transaction.method
          ? [["Forma de pagamento", s.transaction.method]]
          : []),
        ...(s.transaction.reference
          ? [["Referência da transação", s.transaction.reference]]
          : []),
      ],
    },
    {
      type: "table",
      title: "Valores",
      columns: ["Descrição", "Valor"],
      rows: [
        ...s.lines.map((l) => [l.description, brl(l.amountCents)]),
        ["Valor pago", brl(s.amounts.paidCents)],
      ],
      note:
        s.amounts.discountCents + s.amounts.creditCents > 0
          ? `Valor bruto ${brl(s.amounts.grossCents)}; descontos ${brl(s.amounts.discountCents)}; créditos ${brl(s.amounts.creditCents)}.`
          : undefined,
    },
    { type: "note", text: RECEIPT_DISCLAIMER },
  ];

  return renderDocumentPdf({
    eyebrow: s.issuer.name,
    title: `Recibo ${input.number}`,
    headerLines: [
      `Emitido por: ${s.issuer.name}${issuerLine ? ` · ${issuerLine}` : ""}`,
      `Pagador: ${s.payer.organizationName}${s.payer.holderName ? ` (${s.payer.holderName})` : ""}`,
      `Data de emissão: ${fmtDay(input.issuedAt.toISOString())}`,
    ],
    runningHeader: `${s.issuer.name} · Recibo ${input.number}`,
    pdfTitle: `Recibo ${input.number}`,
    sections,
  });
}

// ---------------------------------------------------------------------------
// Emissão e leitura
// ---------------------------------------------------------------------------

export class ReceiptError extends Error {
  constructor(
    readonly code: "NOT_PAID" | "NOT_FOUND",
    message: string,
  ) {
    super(message);
    this.name = "ReceiptError";
  }
}

export interface ReceiptRow {
  id: string;
  number: string;
  chargeId: string;
  organizationId: string;
  productKey: string;
  snapshot: ReceiptSnapshot;
  issuedAt: Date;
}

function toRow(row: {
  id: string;
  number: string;
  chargeId: string;
  organizationId: string;
  productKey: string;
  snapshot: Prisma.JsonValue;
  issuedAt: Date;
}): ReceiptRow {
  return { ...row, snapshot: row.snapshot as unknown as ReceiptSnapshot };
}

async function buildSnapshot(
  db: Db,
  chargeId: string,
): Promise<{ snapshot: ReceiptSnapshot; organizationId: string }> {
  const charge = await db.saasCharge.findUnique({
    where: { id: chargeId },
    select: {
      organizationId: true,
      status: true,
      paidAt: true,
      amountCents: true,
      currency: true,
      lines: true,
      packageCode: true,
      billingCycle: true,
      periodStart: true,
      periodEnd: true,
      subscription: {
        select: {
          holderUserId: true,
          paymentMethod: true,
          product: { select: { key: true } },
          organization: { select: { name: true } },
        },
      },
      attempts: {
        where: { status: "approved", externalId: { not: null } },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { externalId: true, paymentMethod: true },
      },
    },
  });
  if (!charge) throw new ReceiptError("NOT_FOUND", "Cobrança não encontrada.");
  if (!charge.paidAt || !PAID_ONCE.has(charge.status)) {
    throw new ReceiptError(
      "NOT_PAID",
      "Só há recibo para pagamento confirmado.",
    );
  }
  const [company, holder, labels] = await Promise.all([
    getCompanyInfo(),
    db.user.findUnique({
      where: { id: charge.subscription.holderUserId },
      select: { name: true },
    }),
    loadPackageLabels(db),
  ]);
  const lines = (
    Array.isArray(charge.lines) ? (charge.lines as unknown as ChargeLine[]) : []
  ).map((l) => ({ description: l.description, amountCents: l.amountCents }));
  const parts = splitChargeLines(
    Array.isArray(charge.lines)
      ? (charge.lines as unknown as ChargeLine[])
      : [],
  );
  const productKey = charge.subscription.product.key;
  const attempt = charge.attempts[0];
  const method = attempt?.paymentMethod ?? charge.subscription.paymentMethod;
  const brand = billingBrand(productKey);

  const snapshot: ReceiptSnapshot = {
    version: 1,
    issuer: {
      name: company.legalName || "LeadForge Digital",
      document: company.cpfCnpj,
      address: company.fullAddress || company.location,
      email: company.email,
      phone: company.phone,
    },
    payer: {
      organizationName: charge.subscription.organization.name,
      holderName: holder?.name ?? "",
    },
    product: { key: productKey, name: brand },
    plan: {
      code: charge.packageCode,
      label: labels[charge.packageCode] ?? charge.packageCode,
      cycle: charge.billingCycle === "yearly" ? "anual" : "mensal",
    },
    amounts: {
      ...parts,
      paidCents: charge.amountCents,
      currency: charge.currency,
    },
    lines,
    paidAt: charge.paidAt.toISOString(),
    period: {
      start: charge.periodStart.toISOString(),
      end: charge.periodEnd.toISOString(),
    },
    transaction: {
      reference: attempt?.externalId ?? null,
      method: method
        ? (SAAS_PAYMENT_METHOD_LABEL[
            method as keyof typeof SAAS_PAYMENT_METHOD_LABEL
          ] ?? null)
        : null,
    },
  };
  return { snapshot, organizationId: charge.organizationId };
}

/**
 * Emite o recibo da cobrança, uma vez só. Repetir devolve o que já existe
 * (webhook duplicado, refresh, cron e reenvio chegam aqui em paralelo).
 * Recusa cobrança que nunca foi paga (recusada, aberta, anulada, vencida).
 */
export async function ensureReceipt(
  db: PrismaClient,
  chargeId: string,
  now: Date = new Date(),
): Promise<ReceiptRow> {
  const existing = await db.saasReceipt.findUnique({ where: { chargeId } });
  if (existing) return toRow(existing);

  const { snapshot, organizationId } = await buildSnapshot(db, chargeId);
  const year = now.getUTCFullYear();
  try {
    const created = await saasTransaction(db, async (tx) => {
      // Mesmo idioma de `tickets/protocol.ts`: lock por ano + max(seq)+1.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`saas-receipt:${year}`})::bigint)`;
      const again = await tx.saasReceipt.findUnique({ where: { chargeId } });
      if (again) return again;
      const last = await tx.saasReceipt.findFirst({
        where: { year },
        orderBy: { seq: "desc" },
        select: { seq: true },
      });
      const seq = (last?.seq ?? 0) + 1;
      return tx.saasReceipt.create({
        data: {
          year,
          seq,
          number: formatReceiptNumber(year, seq),
          chargeId,
          organizationId,
          productKey: snapshot.product.key,
          snapshot: snapshot as unknown as Prisma.InputJsonValue,
        },
      });
    });
    return toRow(created);
  } catch (error) {
    // Corrida residual no índice único: o outro lado venceu, lê o dele.
    const winner = await db.saasReceipt.findUnique({ where: { chargeId } });
    if (winner) return toRow(winner);
    throw error;
  }
}

/** Estado atual de pagamento da cobrança do recibo (estorno derivado). */
export async function loadReceiptStatus(
  db: Db,
  chargeId: string,
): Promise<ReceiptStatus> {
  const charge = await db.saasCharge.findUnique({
    where: { id: chargeId },
    select: { status: true, amountCents: true },
  });
  if (!charge) throw new ReceiptError("NOT_FOUND", "Cobrança não encontrada.");
  const refunds = await db.saasRefundRequest.aggregate({
    where: { chargeId, status: "confirmed", confirmedCents: { not: null } },
    _sum: { confirmedCents: true },
  });
  return receiptStatusOf({
    chargeStatus: charge.status,
    amountCents: charge.amountCents,
    refundedCents: refunds._sum.confirmedCents ?? 0,
  });
}

/** PDF pronto de um recibo já emitido. Quem chama já autorizou o acesso. */
export async function renderStoredReceiptPdf(
  db: Db,
  receipt: ReceiptRow,
): Promise<Uint8Array> {
  const status = await loadReceiptStatus(db, receipt.chargeId);
  return renderReceiptPdf({
    number: receipt.number,
    issuedAt: receipt.issuedAt,
    snapshot: receipt.snapshot,
    status,
  });
}
