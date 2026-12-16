/**
 * Feature-074.3b — o escritório do teste do LegisPro já está disponível?
 *
 * O teste começa na concessão (`SaasPromotionGrant.startsAt`, imutável). O
 * escritório só existe no LegisPro depois que a ponte responde. Esta parte:
 *
 * - grava UMA vez o marco `legispro_office_ready` (trilha só de inserção) na
 *   primeira sincronização bem-sucedida, com o atraso em relação ao início
 *   do teste. Login e novas sincronizações não mudam nada;
 * - avisa a equipe na trilha comercial quando o atraso passa de 15 min. O
 *   adiamento automático do fim do teste NÃO é feito aqui: a concessão é
 *   imutável por desenho (trigger `saas_promotion_immutable`) e a mudança fica
 *   como decisão pendente (Feature-074, §11);
 * - responde à tela "Estamos preparando seu escritório" (`loadTrialOffice`) e
 *   permite tentar de novo, com limite (`retryTrialOffice`).
 *
 * Nada aqui cobra, cria pacote ou altera a data final do teste.
 */

import type { Prisma } from "@prisma/client";

import { prisma } from "@backend/lib/prisma";
import { consumeSharedRateLimit } from "@backend/lib/rate-limit-store";
import { organizationIdForUser } from "@backend/lib/client-hub/access";
import { PAID_STATUSES } from "@backend/lib/saas-billing/state-machine";
import { saasTransaction } from "@backend/lib/saas-billing/transaction";

export const OFFICE_READY_EVENT = "legispro_office_ready";
/** Atraso a partir do qual a equipe é avisada (decisão do dono, 2026-12-16). */
export const TRIAL_DELAY_ALERT_MS = 15 * 60 * 1000;
export const TRIAL_RETRY_MAX = 3;
export const TRIAL_RETRY_WINDOW_MS = 10 * 60 * 1000;

type Tx = Prisma.TransactionClient;

/** Atraso entre o início do teste e o escritório disponível. Puro. */
export function officeDelay(
  trialStartsAt: Date | null,
  readyAt: Date,
): { delayMs: number | null; alert: boolean } {
  if (!trialStartsAt) return { delayMs: null, alert: false };
  const delayMs = Math.max(0, readyAt.getTime() - trialStartsAt.getTime());
  return { delayMs, alert: delayMs > TRIAL_DELAY_ALERT_MS };
}

/**
 * Grava o marco na primeira sincronização bem-sucedida. Idempotente sob
 * concorrência (trava por organização). Devolve `null` quando o marco já
 * existia. Quem chama engole a falha: o sync nunca cai por causa disto.
 */
export async function recordOfficeReady(
  organizationId: string,
  readyAt: Date,
): Promise<{ delayMs: number | null; alert: boolean } | null> {
  return saasTransaction(prisma, async (tx: Tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"legispro:office-ready"}), hashtext(${organizationId}))`;
    const product = await tx.saasProduct.findUnique({
      where: { key: "erp_juridico" },
      select: { id: true },
    });
    if (!product) return null;
    const existing = await tx.saasGrantEvent.findFirst({
      where: {
        organizationId,
        productId: product.id,
        kind: OFFICE_READY_EVENT,
      },
      select: { id: true },
    });
    if (existing) return null;
    const grant = await tx.saasPromotionGrant.findUnique({
      where: {
        organizationId_productId: { organizationId, productId: product.id },
      },
      select: { startsAt: true },
    });
    const delay = officeDelay(grant?.startsAt ?? null, readyAt);
    await tx.saasGrantEvent.create({
      data: {
        organizationId,
        productId: product.id,
        kind: OFFICE_READY_EVENT,
        payload: {
          readyAt: readyAt.toISOString(),
          trial: grant != null,
          delayMs: delay.delayMs,
        },
      },
    });
    return delay;
  });
}

export type TrialOfficeStage =
  /** Sem rascunho de teste nesta conta. */
  | "not_trial"
  /** Conta confirmada, organização ainda não criada (chamar provision_trial). */
  | "needs_provision"
  /** Organização criada; o LegisPro ainda não confirmou o escritório. */
  | "preparing"
  /** Escritório disponível: "Abrir o LegisPro". */
  | "ready";

export interface TrialOfficeView {
  stage: TrialOfficeStage;
  /** Fim do teste (ISO); nulo sem teste concedido. */
  endsAt: string | null;
  organizationName: string | null;
  /**
   * Feature-074.6: referência opaca da concessão (id), só para deduplicar o
   * StartTrial da medição. Não é dado pessoal; nula sem concessão.
   */
  trialRef: string | null;
}

/** Leitura da própria conta. Sem id de organização, preço ou dado pessoal. */
export async function loadTrialOffice(
  userId: string,
  db: Pick<
    typeof prisma,
    "saasSignupDraft" | "saasPromotionGrant" | "saasGrantEvent" | "saasProduct"
  > = prisma,
): Promise<TrialOfficeView> {
  const draft = await db.saasSignupDraft.findUnique({
    where: { userId },
    select: { intent: true, productKey: true, organizationName: true },
  });
  if (
    !draft ||
    draft.intent !== "trial" ||
    draft.productKey !== "erp_juridico"
  ) {
    return {
      stage: "not_trial",
      endsAt: null,
      organizationName: null,
      trialRef: null,
    };
  }
  const organization = await organizationIdForUser(userId);
  if (!organization) {
    return {
      stage: "needs_provision",
      endsAt: null,
      trialRef: null,
      organizationName: draft.organizationName,
    };
  }
  const product = await db.saasProduct.findUnique({
    where: { key: "erp_juridico" },
    select: { id: true },
  });
  const [grant, ready] = product
    ? await Promise.all([
        db.saasPromotionGrant.findUnique({
          where: {
            organizationId_productId: {
              organizationId: organization.id,
              productId: product.id,
            },
          },
          select: { id: true, endsAt: true },
        }),
        db.saasGrantEvent.findFirst({
          where: {
            organizationId: organization.id,
            productId: product.id,
            kind: OFFICE_READY_EVENT,
          },
          select: { id: true },
        }),
      ])
    : [null, null];
  return {
    stage: ready ? "ready" : "preparing",
    endsAt: grant?.endsAt.toISOString() ?? null,
    organizationName: organization.name,
    trialRef: grant?.id ?? null,
  };
}

export type RetryResult =
  | { kind: "done"; view: TrialOfficeView }
  | { kind: "rate_limited" }
  | { kind: "not_applicable" };

/**
 * "Tentar de novo": chama a ponte uma vez, esperando a resposta, no máximo
 * 3 vezes a cada 10 min por conta. Não reinicia nem prolonga o teste.
 */
export async function retryTrialOffice(
  userId: string,
  sync: (organizationId: string) => Promise<unknown>,
): Promise<RetryResult> {
  const before = await loadTrialOffice(userId);
  if (before.stage === "ready") return { kind: "done", view: before };
  if (before.stage !== "preparing") return { kind: "not_applicable" };
  const limit = await consumeSharedRateLimit(
    `legispro-trial-retry:${userId}`,
    TRIAL_RETRY_MAX,
    TRIAL_RETRY_WINDOW_MS,
  );
  if (!limit.ok) return { kind: "rate_limited" };
  const organization = await organizationIdForUser(userId);
  if (organization) await sync(organization.id);
  return { kind: "done", view: await loadTrialOffice(userId) };
}

/**
 * Feature-074.3d — fim do teste enviado à ponte para o painel do LegisPro
 * mostrar "Teste até …". Só para quem nunca pagou: depois do primeiro
 * pagamento (ou com assinatura paga viva) vai `null` e o LegisPro apaga o
 * aviso. Puro.
 */
export function bridgeTrialEnd(
  grantEndsAt: Date | null,
  paid: boolean,
): string | null {
  if (!grantEndsAt || paid) return null;
  return grantEndsAt.toISOString();
}

/** Leitura para a ponte, dentro da transação da revisão. */
export async function loadBridgeTrialEnd(
  db: Pick<Tx, "saasPromotionGrant" | "saasCharge" | "saasSubscription">,
  organizationId: string,
): Promise<string | null> {
  const product = { key: "erp_juridico" };
  const grant = await db.saasPromotionGrant.findFirst({
    where: { organizationId, product },
    select: { endsAt: true },
  });
  if (!grant) return null;
  const [charges, live] = await Promise.all([
    db.saasCharge.count({
      where: {
        organizationId,
        subscription: { product },
        paidAt: { not: null },
      },
    }),
    db.saasSubscription.count({
      where: { organizationId, product, status: { in: [...PAID_STATUSES] } },
    }),
  ]);
  return bridgeTrialEnd(grant.endsAt, charges + live > 0);
}
