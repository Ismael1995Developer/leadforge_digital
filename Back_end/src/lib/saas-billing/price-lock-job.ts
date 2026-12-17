/**
 * Feature-075 — passada diária do preço travado do LegisPro.
 *
 * Quem assinava antes da versão nova fica 12 meses no preço antigo, contados
 * da liberação da versão nova como alvo de migração. Depois:
 * - 30 dias antes do fim do ano travado, um aviso (painel do LegisPro e e-mail);
 * - em cada período sem aceite, uma proposta de transição (D29: o titular aceita);
 * - sem aceite até o fim dos 3 meses de carência, a assinatura não renova:
 *   `CANCEL_REQUESTED` anula a cobrança em aberto e a recorrência é parada.
 *
 * A decisão é a função pura `decidePriceLock`; aqui só se lê o estado sob as
 * travas da transição (`lockOrganization`) e se grava. Cada assinatura na sua
 * transação. Efeito secundário (aviso, e-mail, ponte, provedor) depois do
 * commit, e nunca derruba a passada. Roda no cron `saas-assinaturas` ANTES de
 * `runSubscriptionJob`, para a renovação já sair na versão aceita.
 */

import type { PrismaClient } from "@prisma/client";
import {
  currentRelease,
  MIGRATION_TARGET_CHANNEL,
} from "../saas-catalog/release";
import type { SaasProductKey } from "../saas-catalog/types";
import { sendClientEmail } from "../saas-client-notifications/client-email";
import { notifyOrganization } from "../saas-client-notifications/notify";
import { notifyLegisproAfterSettlement } from "../saas-legispro-bridge/after-settlement";
import { commercialDate, formatCommercialDate } from "./calendar";
import { stopRecurrence } from "./cancellation";
import { effectiveSaasBillingMode, type SaasBillingMode } from "./mode";
import {
  decidePriceLock,
  priceLockWindow,
  type PriceLockAction,
  type PriceLockWindow,
} from "./price-lock";
import { applySubscriptionEvent } from "./repository";
import { renewalWindowStart } from "./state-machine";
import { saasTransaction } from "./transaction";
import { SaasBillingError } from "./types";
import {
  createTransitionLocked,
  expireStaleProposals,
  lockOrganization,
} from "./version-transition";
import { createHash } from "node:crypto";

const PRODUCT: SaasProductKey = "erp_juridico";
/** Página de plano do LegisPro (a notificação só aceita link do produto). */
const PLAN_HREF = "/painel/configuracoes/plano-e-cobranca";

export const priceLockNoticeKey = (subId: string, target: string) =>
  `price-lock:notice:${subId}:${target}`;
const proposalKey = (transitionId: string) =>
  `price-lock:proposal:${transitionId}`;
export const priceLockCutKey = (subId: string, target: string) =>
  `job:price-lock-cut:${subId}:${target}`;

export interface PriceLockJobResult {
  ran: boolean;
  skipped?: "billing_off" | "no_target";
  checked: number;
  notices: number;
  proposals: number;
  cuts: number;
  failures: { subscriptionId: string; code: string }[];
}

interface Done {
  sub: {
    id: string;
    organizationId: string;
    currentPeriodEnd: Date | null;
    externalProvider: string | null;
    externalSubscriptionId: string | null;
  };
  actions: PriceLockAction[];
  proposalId: string | null;
  cutApplied: boolean;
}

export async function runPriceLockJob(
  db: PrismaClient,
  options: {
    now?: Date;
    mode?: SaasBillingMode;
    limit?: number;
    onlySubscriptionIds?: readonly string[];
  } = {},
): Promise<PriceLockJobResult> {
  const result: PriceLockJobResult = {
    ran: false,
    checked: 0,
    notices: 0,
    proposals: 0,
    cuts: 0,
    failures: [],
  };
  const mode = effectiveSaasBillingMode(options.mode);
  if (mode === "off") return { ...result, skipped: "billing_off" };
  const now = options.now ?? new Date();

  const target = await currentRelease(
    db,
    PRODUCT,
    MIGRATION_TARGET_CHANNEL,
    now,
  );
  if (!target) return { ...result, skipped: "no_target" };
  const window = priceLockWindow(target.effectiveFrom ?? target.releasedAt);
  // Antes do aviso não há o que fazer: nem leitura das assinaturas.
  if (now.getTime() < window.noticeFrom.getTime()) {
    return { ...result, ran: true };
  }

  const candidates = await db.saasSubscription.findMany({
    where: {
      product: { key: PRODUCT },
      status: "active",
      offerVersionId: { not: target.offerVersionId },
      ...(options.onlySubscriptionIds
        ? { id: { in: [...options.onlySubscriptionIds] } }
        : {}),
    },
    select: { id: true },
    orderBy: { updatedAt: "asc" },
    take: options.limit ?? 200,
  });
  result.ran = true;

  for (const { id } of candidates) {
    result.checked += 1;
    let done: Done | null;
    try {
      done = await saasTransaction(
        db,
        (tx) =>
          processOne(tx, id, {
            now,
            window,
            targetVersionId: target.offerVersionId,
            actorUserId: target.actorUserId,
          }),
        { timeout: 20_000 },
      );
    } catch (error) {
      result.failures.push({
        subscriptionId: id,
        code: error instanceof SaasBillingError ? error.code : "UNEXPECTED",
      });
      continue;
    }
    if (!done) continue;
    await afterCommit(db, done, { now, mode, window, target });
    for (const action of done.actions) {
      if (action.kind === "notice") result.notices += 1;
    }
    if (done.proposalId) result.proposals += 1;
    if (done.cutApplied) result.cuts += 1;
  }
  return result;
}

type Tx = Parameters<Parameters<typeof saasTransaction>[1]>[0];

async function processOne(
  tx: Tx,
  subscriptionId: string,
  ctx: {
    now: Date;
    window: PriceLockWindow;
    targetVersionId: string;
    actorUserId: string;
  },
): Promise<Done | null> {
  const head = await tx.saasSubscription.findUnique({
    where: { id: subscriptionId },
    select: { organizationId: true, productId: true },
  });
  if (!head) return null;
  await lockOrganization(tx, head.organizationId, PRODUCT, head.productId);
  await expireStaleProposals(tx, {
    organizationId: head.organizationId,
    productId: head.productId,
    now: ctx.now,
  });

  // Releitura sob a trava: o estado pode ter mudado desde a lista.
  const sub = await tx.saasSubscription.findUniqueOrThrow({
    where: { id: subscriptionId },
    select: {
      id: true,
      organizationId: true,
      status: true,
      billingCycle: true,
      currentPeriodEnd: true,
      offerVersionId: true,
      externalProvider: true,
      externalSubscriptionId: true,
    },
  });
  const live = await tx.saasVersionTransition.findFirst({
    where: {
      organizationId: head.organizationId,
      productId: head.productId,
      status: { in: ["proposed", "scheduled"] },
    },
    select: { status: true, toVersionId: true },
  });
  const noticeSent = Boolean(
    await tx.saasClientNotification.findUnique({
      where: { dedupKey: priceLockNoticeKey(sub.id, ctx.targetVersionId) },
      select: { id: true },
    }),
  );
  const renewalDue =
    sub.currentPeriodEnd !== null &&
    ctx.now.getTime() >= renewalWindowStart(sub.currentPeriodEnd).getTime();

  const actions = decidePriceLock({
    now: ctx.now,
    window: ctx.window,
    targetVersionId: ctx.targetVersionId,
    subscription: {
      status: sub.status,
      billingCycle: sub.billingCycle,
      currentPeriodEnd: sub.currentPeriodEnd,
      offerVersionId: sub.offerVersionId,
    },
    liveTransition: live
      ? {
          status: live.status as "proposed" | "scheduled",
          toVersionId: live.toVersionId,
        }
      : null,
    noticeSent,
    renewalDue,
  });
  if (actions.length === 0) return null;

  let proposalId: string | null = null;
  let cutApplied = false;
  for (const action of actions) {
    if (action.kind === "propose") {
      // Uma proposta por mês comercial e versão: o lembrete mensal.
      const civil = commercialDate(ctx.now);
      const month = `${civil.year}-${civil.month}`;
      const scheduled = await createTransitionLocked(tx, {
        organizationId: sub.organizationId,
        productKey: PRODUCT,
        productId: head.productId,
        actorUserId: ctx.actorUserId,
        reason: "Feature-075: fim do preço travado de 12 meses",
        idempotencyKey: createHash("sha256")
          .update(`price-lock:${sub.id}:${ctx.targetVersionId}:${month}`)
          .digest("hex"),
        now: ctx.now,
      });
      if (scheduled.created) proposalId = scheduled.transitionId;
    }
    if (action.kind === "cut") {
      const applied = await applySubscriptionEvent(tx, {
        subscriptionId: sub.id,
        event: { type: "CANCEL_REQUESTED" },
        now: ctx.now,
        source: "job",
        dedupKey: priceLockCutKey(sub.id, ctx.targetVersionId),
        reason: "Feature-075: novo preço não aceito na carência",
      });
      cutApplied = applied.outcome === "applied";
    }
  }
  return { sub, actions, proposalId, cutApplied };
}

/** Avisos e provedor depois do commit; nada aqui lança. */
async function afterCommit(
  db: PrismaClient,
  done: Done,
  ctx: {
    now: Date;
    mode: SaasBillingMode;
    window: PriceLockWindow;
    target: { offerVersionId: string };
  },
): Promise<void> {
  const { sub } = done;
  const lockedUntil = formatCommercialDate(ctx.window.lockedUntil);
  const graceEnds = formatCommercialDate(ctx.window.graceEndsAt);
  const send = async (dedupKey: string, title: string, body: string) => {
    const outcome = await notifyOrganization(db, {
      organizationId: sub.organizationId,
      productKey: PRODUCT,
      category: "FINANCIAL",
      title,
      body,
      href: PLAN_HREF,
      dedupKey,
      source: "system",
    });
    if (outcome.kind === "created") {
      await sendClientEmail(db, {
        organizationId: sub.organizationId,
        productKey: PRODUCT,
        title,
        body,
      }).catch(() => false);
    }
  };

  for (const action of done.actions) {
    if (action.kind === "notice") {
      await send(
        priceLockNoticeKey(sub.id, ctx.target.offerVersionId),
        `Novo preço do LegisPro a partir de ${lockedUntil}`,
        `O preço do seu plano ficou travado por 12 meses e vale até ${lockedUntil}. ` +
          "Depois dessa data, a renovação passa para a tabela nova. O titular da conta " +
          "pode aceitar o novo valor em Plano e cobrança. Sem o aceite, a assinatura " +
          `continua no preço atual até ${graceEnds} e então não é renovada.`,
      );
    }
    if (action.kind === "propose" && done.proposalId) {
      const until = action.renewalsLeft > 0 ? graceEnds : formatEnd(sub);
      await send(
        proposalKey(done.proposalId),
        "Aceite pendente do novo preço do LegisPro",
        "A renovação da sua assinatura aguarda o aceite do novo preço pelo titular, " +
          "em Plano e cobrança. Enquanto isso, você continua pagando o valor atual. " +
          `Sem o aceite, a assinatura não é renovada depois de ${until}.`,
      );
    }
    if (action.kind === "cut" && done.cutApplied) {
      await send(
        priceLockCutKey(sub.id, ctx.target.offerVersionId),
        "Sua assinatura do LegisPro não será renovada",
        "O novo preço não foi aceito durante a carência. A assinatura termina em " +
          `${formatEnd(sub)} e as cobranças em aberto foram canceladas. Para continuar, ` +
          "o titular pode aceitar o novo plano em Plano e cobrança.",
      );
      notifyLegisproAfterSettlement(sub.id);
      await stopRecurrence(sub, { now: ctx.now, mode: ctx.mode }).catch(
        () => "pending" as const,
      );
    }
  }
}

function formatEnd(sub: { currentPeriodEnd: Date | null }): string {
  return sub.currentPeriodEnd
    ? formatCommercialDate(sub.currentPeriodEnd)
    : "o fim do período pago";
}
