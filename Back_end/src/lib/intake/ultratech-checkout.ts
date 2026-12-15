/**
 * Checkout hospedado da Ultratech na LeadForge.
 *
 * O site da Ultratech não cobra mais nada: a intake (`/api/public/projetos-solar`
 * e `/api/public/planos-ultratech`) devolve um `checkoutUrl` absoluto para
 * `/checkout/ultratech/<token>` (token assinado e com validade, ver
 * `ultratech-checkout-token.ts`). Quando o cliente clica em "Ir para o
 * pagamento", nasce (ou é reaproveitada) uma Invoice a receber no espaço
 * `solar`, e o pagamento segue o caminho que já existe para toda cobrança:
 * `/cobranca/<shareToken>` → `/api/pagamentos/criar` (valor da Invoice, nunca do
 * navegador) → webhook/reconsulta → `settleInvoiceFromApprovedPayment` →
 * `afterInvoiceSettled` → `afterUltratechInvoiceSettled` (este arquivo).
 *
 * O vínculo Invoice ↔ Project/Client fica no próprio `data` do registro:
 * `data.checkoutUltratech = { invoiceId, valorCentavos, ... }`. Sem migração.
 *
 * Não importa `lib/cobranca` (que importa este módulo): sem ciclo.
 */

import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { ConflictError, NotFoundError } from "@backend/lib/api";
import { sendEmail } from "@backend/lib/email/sender";
import { dateKeyInTimeZone } from "@backend/lib/shared/dates";
import {
  planoPaymentConfirmationEmail,
  planoUltratechNotificationEmail,
} from "./solar-plano-emails";
import { numeroDoData } from "./ultratech-precos";
import {
  signUltratechCheckoutToken,
  verifyUltratechCheckoutToken,
  type UltratechCheckoutClaims,
  type UltratechCheckoutKind,
} from "./ultratech-checkout-token";

const TENANT_ID = "leadforge";
const SPACE = "solar";
const DUE_DAYS = 3;
const OPERATION_TIME_ZONE = "America/Sao_Paulo";
const ULTRATECH_EMAIL =
  process.env.ULTRATECH_NOTIFY_EMAIL || "ultratechsistemas@gmail.com";

/**
 * Para onde o botão "Voltar para a Ultratech" leva. FIXO no servidor: nunca
 * vem de parâmetro do navegador (sem open redirect). O `status` que vai junto
 * é só texto de exibição, de uma lista fechada.
 */
export const ULTRATECH_RETURN_URL = "https://ultratechsistemas.com.br/obrigado";

export const ULTRATECH_RETURN_STATUSES = [
  "aprovado",
  "pendente",
  "recusado",
] as const;
export type UltratechReturnStatus = (typeof ULTRATECH_RETURN_STATUSES)[number];

export function ultratechReturnHref(status: UltratechReturnStatus): string {
  const safe: UltratechReturnStatus = ULTRATECH_RETURN_STATUSES.includes(status)
    ? status
    : "pendente";
  return `${ULTRATECH_RETURN_URL}?status=${safe}`;
}

// ---------------------------------------------------------------------------
// Link emitido pela intake
// ---------------------------------------------------------------------------

function isLoopback(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "[::1]" ||
    hostname === "::1"
  );
}

/**
 * Origem pública da LeadForge para montar o link absoluto. Só `https:` (ou
 * `http:` em loopback, para desenvolvimento e teste); qualquer outra coisa →
 * `null`, e a intake devolve `checkoutUrl: null` em vez de um link quebrado.
 */
export function leadforgePublicOrigin(): string | null {
  const raw =
    process.env.NEXT_PUBLIC_BASE_URL?.trim() ||
    "https://leadforgedigital.com.br";
  try {
    const url = new URL(raw);
    if (url.protocol === "https:") return url.origin;
    if (url.protocol === "http:" && isLoopback(url.hostname)) return url.origin;
    return null;
  } catch {
    return null;
  }
}

function toCentavos(valor: number | null | undefined): number | null {
  if (valor == null || !Number.isFinite(valor) || valor <= 0) return null;
  return Math.round(valor * 100);
}

export interface UltratechCheckoutLink {
  checkoutUrl: string | null;
  /** Expiração do link (ISO), ou `null` quando não há link. */
  checkoutExpiraEm: string | null;
}

/**
 * Link do checkout para a resposta da intake. Sem valor a cobrar (zero,
 * "sob consulta"), sem segredo ou sem origem pública válida → nulls.
 */
export function buildUltratechCheckoutLink(
  input: {
    kind: UltratechCheckoutKind;
    reference: string;
    valorDevido: number | null | undefined;
  },
  now: number = Date.now(),
): UltratechCheckoutLink {
  const none = { checkoutUrl: null, checkoutExpiraEm: null };
  const valorCentavos = toCentavos(input.valorDevido);
  if (!valorCentavos) return none;
  const origin = leadforgePublicOrigin();
  if (!origin) {
    console.warn(
      "[ultratech-checkout] NEXT_PUBLIC_BASE_URL não é https: link de checkout não emitido.",
    );
    return none;
  }
  const signed = signUltratechCheckoutToken(
    { kind: input.kind, reference: input.reference, valorCentavos },
    now,
  );
  if (!signed) return none;
  return {
    checkoutUrl: `${origin}/checkout/ultratech/${signed.token}`,
    checkoutExpiraEm: new Date(signed.expiresAt).toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Marcador gravado no `data` do Project/Client
// ---------------------------------------------------------------------------

interface CheckoutMarker {
  invoiceId: string;
  valorCentavos: number;
  /** Preenchidos quando a Invoice é liquidada. */
  pagoEm?: string;
  paymentId?: string | null;
  /** Plano: e-mails de confirmação já disparados para esta Invoice. */
  emailsEnviados?: boolean;
}

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonRecord)
    : {};
}

function readMarker(data: unknown): CheckoutMarker | null {
  const raw = asRecord(asRecord(data).checkoutUltratech);
  if (typeof raw.invoiceId !== "string" || !raw.invoiceId) return null;
  return {
    invoiceId: raw.invoiceId,
    valorCentavos: Number(raw.valorCentavos) || 0,
    pagoEm: typeof raw.pagoEm === "string" ? raw.pagoEm : undefined,
    paymentId: typeof raw.paymentId === "string" ? raw.paymentId : null,
    emailsEnviados: raw.emailsEnviados === true,
  };
}

function withMarker(
  data: unknown,
  marker: CheckoutMarker,
): Prisma.InputJsonValue {
  const clean: JsonRecord = {};
  for (const [k, v] of Object.entries(marker)) {
    if (v !== undefined) clean[k] = v;
  }
  return {
    ...asRecord(data),
    checkoutUltratech: clean,
  } as Prisma.InputJsonValue;
}

// ---------------------------------------------------------------------------
// Alvo do checkout (Project de microgeração ou Client do plano)
// ---------------------------------------------------------------------------

type Db = Prisma.TransactionClient | typeof prisma;

interface CheckoutTarget {
  kind: UltratechCheckoutKind;
  reference: string;
  clientId: string;
  data: unknown;
  /** Valor devido calculado no servidor (reais). */
  devido: number;
  description: string;
  payerName: string | null;
}

const brl = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 });

async function loadTarget(
  claims: UltratechCheckoutClaims,
  db: Db,
): Promise<CheckoutTarget | null> {
  if (claims.kind === "projeto") {
    const project = await db.project.findFirst({
      where: {
        id: claims.reference,
        tenantId: TENANT_ID,
        space: SPACE,
        deletedAt: null,
      },
      select: {
        id: true,
        clientId: true,
        data: true,
        client: { select: { companyName: true, deletedAt: true } },
      },
    });
    if (!project?.clientId || !project.client || project.client.deletedAt) {
      return null;
    }
    const data = asRecord(project.data);
    const devido = numeroDoData(data.precoEstimado);
    if (devido == null || toCentavos(devido) !== claims.valorCentavos) {
      return null;
    }
    const potencia = numeroDoData(data.potenciaKwp);
    return {
      kind: "projeto",
      reference: project.id,
      clientId: project.clientId,
      data: project.data,
      devido,
      description: `Projeto de microgeração${
        potencia ? ` — ${brl.format(potencia)} kWp` : ""
      }`,
      payerName: project.client.companyName,
    };
  }

  const client = await db.client.findFirst({
    where: {
      id: claims.reference,
      tenantId: TENANT_ID,
      space: SPACE,
      deletedAt: null,
    },
    select: { id: true, data: true, companyName: true },
  });
  if (!client) return null;
  const data = asRecord(client.data);
  const devido = numeroDoData(data.valorPlano);
  if (devido == null || toCentavos(devido) !== claims.valorCentavos) {
    return null;
  }
  const plano = typeof data.plano === "string" ? data.plano : "Ultratech";
  const ciclo = data.cicloPlano === "anual" ? "anual" : "mensal";
  return {
    kind: "plano",
    reference: client.id,
    clientId: client.id,
    data: client.data,
    devido,
    description: `Plano ${plano} (${ciclo})`,
    payerName: client.companyName,
  };
}

/**
 * Pagamento já aprovado pelo repasse da Ultratech antiga (Mercado Pago dela),
 * gravado com `reference` = projectId/clientId. Durante a transição, um
 * pedido que já foi pago por lá nunca ganha uma segunda cobrança aqui.
 */
async function paidByLegacyForward(
  reference: string,
  db: Db,
): Promise<boolean> {
  const payment = await db.payment.findFirst({
    where: {
      tenantId: TENANT_ID,
      space: SPACE,
      reference,
      status: "approved",
    },
    select: { id: true },
  });
  return Boolean(payment);
}

async function markerInvoiceStatus(
  marker: CheckoutMarker | null,
  clientId: string,
  db: Db,
) {
  if (!marker) return null;
  return db.invoice.findFirst({
    where: {
      id: marker.invoiceId,
      tenantId: TENANT_ID,
      space: SPACE,
      clientId,
      type: "RECEIVABLE",
      deletedAt: null,
    },
    select: { id: true, status: true, amount: true, shareToken: true },
  });
}

// ---------------------------------------------------------------------------
// Página pública /checkout/ultratech/[token]
// ---------------------------------------------------------------------------

export interface UltratechCheckoutView {
  kind: UltratechCheckoutKind;
  description: string;
  amount: number;
  payerName: string | null;
  alreadyPaid: boolean;
}

/** Dados da página. Token ruim, alvo sumido ou valor divergente → `null` (404). */
export async function loadUltratechCheckout(
  token: string,
  now: number = Date.now(),
): Promise<UltratechCheckoutView | null> {
  const claims = verifyUltratechCheckoutToken(token, now);
  if (!claims) return null;
  const target = await loadTarget(claims, prisma);
  if (!target) return null;
  const invoice = await markerInvoiceStatus(
    readMarker(target.data),
    target.clientId,
    prisma,
  );
  const alreadyPaid =
    invoice?.status === "PAID" ||
    (await paidByLegacyForward(target.reference, prisma));
  return {
    kind: target.kind,
    description: target.description,
    amount: target.devido,
    payerName: target.payerName,
    alreadyPaid,
  };
}

// ---------------------------------------------------------------------------
// Invoice sob demanda (POST /api/public/checkout/ultratech/[token]/invoice)
// ---------------------------------------------------------------------------

export interface UltratechCheckoutInvoiceResult {
  invoiceId: string;
  /** Caminho público da cobrança (o shareToken da Invoice é a credencial). */
  chargeUrl: string;
  reused: boolean;
}

function dueDateFrom(now: Date): Date {
  const [y, m, d] = dateKeyInTimeZone(now, OPERATION_TIME_ZONE)
    .split("-")
    .map(Number);
  return new Date(Date.UTC(y, m - 1, d + DUE_DAYS));
}

function lockKey(claims: UltratechCheckoutClaims): string {
  return `ultratech-checkout:${claims.kind}:${claims.reference}`;
}

/**
 * Cria ou reaproveita a Invoice do checkout. Idempotente: lock por
 * projeto/cliente + marcador no `data`. Dois cliques, duas abas ou o mesmo
 * link aberto de novo reaproveitam a mesma Invoice PENDING. Paga → 409.
 * Plano cujo valor mudou (o cliente assinou outro plano) → a pendente antiga
 * é cancelada e nasce outra; nunca ficam duas cobranças abertas.
 */
export async function ensureUltratechCheckoutInvoice(
  token: string,
  options: { now?: Date } = {},
): Promise<UltratechCheckoutInvoiceResult> {
  const now = options.now ?? new Date();
  const claims = verifyUltratechCheckoutToken(token, now.getTime());
  if (!claims) throw new NotFoundError("Checkout não encontrado.");

  const outcome = await prisma.$transaction(
    async (tx) => {
      const key = lockKey(claims);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;

      const target = await loadTarget(claims, tx);
      if (!target) throw new NotFoundError("Checkout não encontrado.");
      if (await paidByLegacyForward(target.reference, tx)) {
        throw new ConflictError("Este pagamento já foi confirmado.");
      }

      const marker = readMarker(target.data);
      const existing = await markerInvoiceStatus(marker, target.clientId, tx);
      if (existing?.status === "PAID") {
        throw new ConflictError("Este pagamento já foi confirmado.");
      }
      if (existing?.status === "PENDING") {
        const sameAmount =
          Math.round(Number(existing.amount) * 100) === claims.valorCentavos;
        if (sameAmount) {
          const shareToken = existing.shareToken ?? randomUUID();
          if (!existing.shareToken) {
            await tx.invoice.update({
              where: { id: existing.id },
              data: { shareToken },
            });
          }
          return { invoiceId: existing.id, shareToken, reused: true };
        }
        await tx.invoice.update({
          where: { id: existing.id },
          data: {
            status: "CANCELLED",
            cancelledAt: now,
            cancelReason:
              "Substituída por um novo checkout do site Ultratech (valor mudou).",
          },
        });
      }

      const shareToken = randomUUID();
      const invoice = await tx.invoice.create({
        data: {
          tenantId: TENANT_ID,
          space: SPACE,
          clientId: target.clientId,
          type: "RECEIVABLE",
          description: target.description.slice(0, 200),
          amount: claims.valorCentavos / 100,
          dueDate: dueDateFrom(now),
          shareToken,
          // O link já está com o cliente (ele mesmo abriu o checkout): o cron
          // de cobrança não reenvia. Vencida, segue a regra normal do espaço.
          chargeSentAt: now,
          notes:
            target.kind === "projeto"
              ? `Checkout do site Ultratech (projeto ${target.reference}).`
              : "Checkout do site Ultratech (assinatura de plano).",
        },
        select: { id: true },
      });

      const newMarker: CheckoutMarker = {
        invoiceId: invoice.id,
        valorCentavos: claims.valorCentavos,
      };
      if (target.kind === "projeto") {
        await tx.project.update({
          where: { id: target.reference },
          data: { data: withMarker(target.data, newMarker) },
        });
      } else {
        await tx.client.update({
          where: { id: target.reference },
          data: { data: withMarker(target.data, newMarker) },
        });
      }
      return { invoiceId: invoice.id, shareToken, reused: false };
    },
    { timeout: 15_000 },
  );

  return {
    invoiceId: outcome.invoiceId,
    chargeUrl: `/cobranca/${outcome.shareToken}`,
    reused: outcome.reused,
  };
}

// ---------------------------------------------------------------------------
// Reconhecimento da Invoice e pós-pagamento
// ---------------------------------------------------------------------------

export interface UltratechCheckoutOrigin {
  kind: UltratechCheckoutKind;
  /** projectId (projeto) ou clientId (plano). */
  reference: string;
}

/** A Invoice nasceu no checkout da Ultratech? Devolve o projeto/cliente. */
export async function findUltratechCheckoutByInvoice(
  invoiceId: string,
  db: Db = prisma,
): Promise<UltratechCheckoutOrigin | null> {
  if (!invoiceId) return null;
  const path = ["checkoutUltratech", "invoiceId"];
  const project = await db.project.findFirst({
    where: {
      tenantId: TENANT_ID,
      space: SPACE,
      data: { path, equals: invoiceId },
    },
    select: { id: true },
  });
  if (project) return { kind: "projeto", reference: project.id };
  const client = await db.client.findFirst({
    where: {
      tenantId: TENANT_ID,
      space: SPACE,
      data: { path, equals: invoiceId },
    },
    select: { id: true },
  });
  if (client) return { kind: "plano", reference: client.id };
  return null;
}

/**
 * Chamado por `afterInvoiceSettled` (webhook, reconsulta e baixa manual)
 * depois que a Invoice já está PAID. Grava o pagamento no projeto/cliente e
 * liga o Payment a ele; no plano, dispara os mesmos e-mails que o repasse da
 * Ultratech disparava, uma vez só por Invoice. Idempotente; nunca mexe na
 * baixa em si. Quem chama engole falhas.
 */
export async function afterUltratechInvoiceSettled(inv: {
  id: string;
  tenantId: string;
  space: string;
}): Promise<void> {
  if (inv.tenantId !== TENANT_ID || inv.space !== SPACE) return;

  const result = await prisma.$transaction(
    async (tx) => {
      const origin = await findUltratechCheckoutByInvoice(inv.id, tx);
      if (!origin) return null;
      const key = `ultratech-checkout:${origin.kind}:${origin.reference}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;

      const invoice = await tx.invoice.findUnique({
        where: { id: inv.id },
        select: { status: true, amount: true, paidAt: true, paymentId: true },
      });
      if (invoice?.status !== "PAID") return null;

      const row =
        origin.kind === "projeto"
          ? await tx.project.findUnique({
              where: { id: origin.reference },
              select: { data: true },
            })
          : await tx.client.findUnique({
              where: { id: origin.reference },
              select: { data: true },
            });
      const marker = readMarker(row?.data);
      if (!row || marker?.invoiceId !== inv.id) return null;

      const sendPlanEmails = origin.kind === "plano" && !marker.emailsEnviados;
      // Replay do mesmo pagamento (webhook duplicado, reconsulta): já gravado.
      const alreadyRecorded = Boolean(marker.pagoEm) && !sendPlanEmails;
      if (!alreadyRecorded) {
        const updated: CheckoutMarker = {
          ...marker,
          pagoEm: (invoice.paidAt ?? new Date()).toISOString(),
          paymentId: invoice.paymentId ?? null,
          ...(origin.kind === "plano" ? { emailsEnviados: true } : {}),
        };
        if (origin.kind === "projeto") {
          await tx.project.update({
            where: { id: origin.reference },
            data: { data: withMarker(row.data, updated) },
          });
        } else {
          await tx.client.update({
            where: { id: origin.reference },
            data: { data: withMarker(row.data, updated) },
          });
        }
      }

      // Payment do gateway ligado ao projeto/cliente (a `reference` dele é
      // `invoice:<id>`; o vínculo com o pedido da Ultratech vai no metadata).
      if (invoice.paymentId) {
        const payment = await tx.payment.findUnique({
          where: { id: invoice.paymentId },
          select: { metadata: true },
        });
        const meta = asRecord(payment?.metadata);
        if (payment && !meta.ultratech) {
          await tx.payment.update({
            where: { id: invoice.paymentId },
            data: {
              metadata: {
                ...meta,
                ultratech:
                  origin.kind === "projeto"
                    ? { kind: "projeto", projectId: origin.reference }
                    : { kind: "plano", clientId: origin.reference },
              } as Prisma.InputJsonValue,
            },
          });
        }
      }

      return {
        origin,
        sendPlanEmails,
        amount: Number(invoice.amount),
      };
    },
    { timeout: 15_000 },
  );

  if (!result?.sendPlanEmails) return;

  const client = await prisma.client.findUnique({
    where: { id: result.origin.reference },
    select: {
      id: true,
      companyName: true,
      whatsapp: true,
      email: true,
      data: true,
    },
  });
  if (!client?.email) return;
  const data = asRecord(client.data);
  const emailData = {
    nome: client.companyName,
    whatsapp: client.whatsapp,
    plano: String(data.plano ?? "Ultratech"),
    ciclo: data.cicloPlano === "anual" ? "anual" : "mensal",
    valor: result.amount,
  };
  await Promise.allSettled([
    sendEmail({
      to: client.email,
      subject: "Pagamento confirmado — Ultratech Sistemas",
      html: planoPaymentConfirmationEmail(emailData),
      senderProfile: "FINANCE",
    }),
    sendEmail({
      to: ULTRATECH_EMAIL,
      subject: `Nova assinatura paga — ${client.companyName}`,
      html: planoUltratechNotificationEmail({
        ...emailData,
        email: client.email,
        clientId: client.id,
      }),
      senderProfile: "SUPPORT",
    }),
  ]);
}
