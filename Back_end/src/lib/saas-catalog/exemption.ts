/**
 * Isenção de cobrança (Feature-048.7): o Master concede um pacote SEM cobrança,
 * com motivo escrito, com ou sem prazo, e pode ativar e desativar a qualquer
 * momento. É o mesmo mecanismo do pacote concedido (`SaasPackageAssignment`,
 * `simulated = true`): sem fatura, sem renovação, sem MRR, e conta como acesso.
 *
 * Isentar quem JÁ PAGA (D3): a assinatura encerra na hora (sem estorno
 * automático) e a recorrência no provedor é cancelada ANTES de gravar; se o
 * provedor falhar, nada é gravado e a falha vira item de conciliação. O direito
 * não aceita assinatura e pacote concedido juntos, por isso o encerramento e a
 * concessão acontecem na mesma transação.
 *
 * Desativar não apaga nada: grava uma linha `ended` (histórico preservado). Quem
 * volta a ser isentado ganha NOVA concessão, com novo motivo.
 */

import { randomBytes } from "node:crypto";
import { z } from "zod";
import { ConflictError, TooManyRequestsError } from "@backend/lib/api-errors";
import { logCommercialEvent } from "@backend/lib/comercial/eventos";
import { prisma } from "@backend/lib/prisma";
import { consumeSharedRateLimit } from "@backend/lib/rate-limit-store";
import { saasTransaction } from "@backend/lib/saas-billing/transaction";
import { applySubscriptionEvent } from "@backend/lib/saas-billing/repository";
import { getSaasBillingProvider } from "@backend/lib/saas-billing/provider/registry";
import type { SaasBillingMode } from "@backend/lib/saas-billing/mode";
import {
  AGENCY_CRM_SPACE,
  AGENCY_CRM_TENANT_ID,
} from "@backend/lib/saas-crm/agency";
import { notifyOrganization } from "@backend/lib/saas-client-notifications/notify";
import { syncOrganizationToLegispro } from "@backend/lib/saas-legispro-bridge/sync";

import { SaasCatalogError } from "./publication";
import { assignSimulatedPackage } from "./repository";
import { AuthorizedOrganizationScope } from "./scope";
import type { SaasProductKey } from "./types";

const LIVE = [
  "active",
  "past_due",
  "cancel_at_period_end",
  "read_only",
  "suspended",
] as const;

export const exemptionBodySchema = z
  .object({
    productKey: z.enum(["leadforge_flow", "erp_juridico"]),
    action: z.enum(["enable", "disable"]),
    packageCode: z.enum(["plus", "premium"]).default("plus"),
    /** Nulo ou ausente = sem prazo. */
    periodEndsAt: z.string().datetime({ offset: true }).nullable().optional(),
    reason: z.string().trim().min(10).max(300),
  })
  .strict();
export type ExemptionBody = z.infer<typeof exemptionBodySchema>;

export interface ExemptionView {
  productKey: SaasProductKey;
  exempt: boolean;
  packageCode: string | null;
  /** Nulo = sem prazo. */
  periodEndsAt: string | null;
  reason: string | null;
  since: string | null;
  /** A organização tem assinatura paga em vigor (isentar a encerra). */
  hasPaidSubscription: boolean;
  history: Array<{
    createdAt: string;
    standing: string;
    packageCode: string;
    periodEndsAt: string | null;
    reason: string | null;
    /** Quem concedeu ou encerrou ("Sistema" quando o prazo venceu). */
    actorName: string | null;
  }>;
}

export async function getExemptionView(
  organizationId: string,
  productKey: SaasProductKey,
  now: Date = new Date(),
): Promise<ExemptionView> {
  const productId = (
    await prisma.saasProduct.findUnique({
      where: { key: productKey },
      select: { id: true },
    })
  )?.id;
  const [rows, live, events] = await Promise.all([
    prisma.saasPackageAssignment.findMany({
      where: {
        organizationId,
        product: { key: productKey },
        simulated: true,
        standing: "active",
      },
      orderBy: { createdAt: "desc" },
      take: 1,
    }),
    prisma.saasSubscription.count({
      where: {
        organizationId,
        product: { key: productKey },
        status: { in: [...LIVE] },
      },
    }),
    productId
      ? prisma.saasGrantEvent.findMany({
          where: { organizationId, productId, kind: "package_assigned" },
          orderBy: { createdAt: "desc" },
          take: 10,
        })
      : Promise.resolve([]),
  ]);
  // Responsável de cada linha do histórico (Feature-060.4): nome, nunca e-mail.
  const actorIds = [
    ...new Set(
      events
        .map((e) => (e.payload ?? {}) as Record<string, unknown>)
        .map((p) => (typeof p.actorId === "string" ? p.actorId : null))
        .filter((id): id is string => id !== null && id !== "system"),
    ),
  ];
  const actors = actorIds.length
    ? await prisma.user.findMany({
        where: { id: { in: actorIds } },
        select: { id: true, name: true },
      })
    : [];
  const actorNames = new Map(actors.map((u) => [u.id, u.name]));
  const current = rows[0];
  const exempt =
    Boolean(current) &&
    (current!.periodEndsAt === null || current!.periodEndsAt > now);
  return {
    productKey,
    exempt,
    packageCode: exempt ? (current?.packageCode ?? null) : null,
    periodEndsAt: exempt
      ? (current?.periodEndsAt?.toISOString() ?? null)
      : null,
    reason: exempt ? (current?.reason ?? null) : null,
    since: exempt ? (current?.createdAt.toISOString() ?? null) : null,
    hasPaidSubscription: live > 0,
    history: events.map((e) => {
      const p = (e.payload ?? {}) as Record<string, unknown>;
      return {
        createdAt: e.createdAt.toISOString(),
        standing: typeof p.standing === "string" ? p.standing : "",
        packageCode: typeof p.packageCode === "string" ? p.packageCode : "",
        periodEndsAt:
          typeof p.periodEndsAt === "string" ? p.periodEndsAt : null,
        reason: typeof p.reason === "string" ? p.reason : null,
        actorName:
          p.actorId === "system"
            ? "Sistema"
            : typeof p.actorId === "string"
              ? (actorNames.get(p.actorId) ?? null)
              : null,
      };
    }),
  };
}

export async function setExemption(input: {
  organizationId: string;
  actorId: string;
  body: ExemptionBody;
  now?: Date;
  mode?: SaasBillingMode;
}): Promise<{ changed: boolean; view: ExemptionView }> {
  const now = input.now ?? new Date();
  const body = exemptionBodySchema.parse(input.body);
  const periodEndsAt = body.periodEndsAt ? new Date(body.periodEndsAt) : null;
  if (body.action === "enable" && periodEndsAt && periodEndsAt <= now) {
    throw new SaasCatalogError(
      "RELEASE_INVALID",
      "o fim da isenção precisa estar no futuro (deixe em branco para sem prazo)",
    );
  }
  const allowed = await consumeSharedRateLimit(
    `saas-exemption:${input.actorId}`,
    10,
    60_000,
  );
  if (!allowed.ok) throw new TooManyRequestsError();

  const org = await prisma.saasOrganization.findUnique({
    where: { id: input.organizationId },
    select: { id: true },
  });
  if (!org) throw new SaasCatalogError("NOT_FOUND", "organização inexistente");

  // Isentar quem paga: a recorrência para ANTES de gravar. Falhou = nada muda.
  if (body.action === "enable") {
    const live = await prisma.saasSubscription.findFirst({
      where: {
        organizationId: org.id,
        product: { key: body.productKey },
        status: { in: [...LIVE] },
      },
      select: {
        id: true,
        externalProvider: true,
        externalSubscriptionId: true,
      },
    });
    const provider = getSaasBillingProvider(input.mode);
    if (
      live?.externalSubscriptionId &&
      provider?.cancelSubscription &&
      live.externalProvider === provider.key
    ) {
      try {
        await provider.cancelSubscription(live.externalSubscriptionId);
      } catch {
        await prisma.saasReconciliationItem.createMany({
          data: [
            {
              kind: "payment_not_applied",
              dedupKey: `recon:exempt_cancel_subscription:${live.id}`,
              subscriptionId: live.id,
              detail: { reason: "subscription_not_cancelled_before_exemption" },
            },
          ],
          skipDuplicates: true,
        });
        throw new ConflictError(
          "Não foi possível cancelar a cobrança recorrente no provedor agora. Nada foi alterado; tente de novo.",
        );
      }
    }
  }

  const changed = await saasTransaction(prisma, async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`saas-admin-grant:${org.id}`})::bigint)`;
    const scope = AuthorizedOrganizationScope.fromLoadedRow(org);
    const productFilter = {
      organizationId: org.id,
      product: { key: body.productKey },
    };

    // Só uma isenção ocupa a vaga "um pacote em vigor" (índice único do banco).
    // Encerrar é ATUALIZAR essa linha para `ended`; o histórico fica nos eventos.
    const occupying = await tx.saasPackageAssignment.findFirst({
      where: { ...productFilter, simulated: true, standing: "active" },
      orderBy: { createdAt: "desc" },
    });
    const stillValid =
      occupying &&
      (occupying.periodEndsAt === null || occupying.periodEndsAt > now);

    const endOccupying = async (why: string) => {
      if (!occupying) return;
      await tx.saasPackageAssignment.update({
        where: { id: occupying.id },
        data: { standing: "ended" },
      });
      await tx.saasGrantEvent.create({
        data: {
          organizationId: org.id,
          productId: occupying.productId,
          kind: "package_assigned",
          payload: {
            offerVersionId: occupying.offerVersionId,
            packageCode: occupying.packageCode,
            standing: "ended",
            simulated: true,
            assignmentId: occupying.id,
            actorId: input.actorId,
            reason: why,
          },
        },
      });
    };

    if (body.action === "disable") {
      if (!occupying) return false;
      await endOccupying(body.reason);
      return true;
    }

    // enable
    if (
      stillValid &&
      occupying.packageCode === body.packageCode &&
      (occupying.periodEndsAt?.getTime() ?? null) ===
        (periodEndsAt?.getTime() ?? null)
    ) {
      return false; // já é exatamente esta isenção
    }
    const live = await tx.saasSubscription.findFirst({
      where: { ...productFilter, status: { in: [...LIVE] } },
      select: { id: true },
    });
    if (live) {
      const result = await applySubscriptionEvent(tx, {
        subscriptionId: live.id,
        event: { type: "ADMIN_END" },
        now,
        source: "admin",
        dedupKey: `admin:exempt-end:${live.id}`,
        actorUserId: input.actorId,
        reason: body.reason,
      });
      if (result.outcome === "rejected") {
        throw new ConflictError(
          "Esta assinatura precisa de revisão manual (chargeback ou suspensão administrativa) antes de isentar.",
        );
      }
    }
    // Bug-044: contratação ainda não paga é abandonada e a cobrança aberta
    // fica anulada (`void`); isento não recebe cobrança.
    const unpaid = await tx.saasSubscription.findMany({
      where: { ...productFilter, status: "pending_payment" },
      select: { id: true },
    });
    for (const sub of unpaid) {
      await applySubscriptionEvent(tx, {
        subscriptionId: sub.id,
        event: { type: "CANCEL_REQUESTED" },
        now,
        source: "admin",
        dedupKey: `admin:exempt-abandon:${sub.id}`,
        actorUserId: input.actorId,
        reason: body.reason,
      });
    }
    await endOccupying(`substituída: ${body.reason}`.slice(0, 300));
    await assignSimulatedPackage(tx, {
      scope,
      productKey: body.productKey,
      packageCode: body.packageCode,
      standing: "active",
      periodEndsAt,
      actorId: input.actorId,
      reason: body.reason,
    });
    return true;
  });

  const view = await getExemptionView(org.id, body.productKey, now);
  if (changed) {
    // Depois do commit; nunca lançam. Só ids e o motivo escrito pelo Master.
    await logCommercialEvent({
      tenantId: AGENCY_CRM_TENANT_ID,
      space: AGENCY_CRM_SPACE,
      type: "saas.exemption_changed",
      message: `Isenção ${body.action === "enable" ? "concedida" : "desativada"} (${body.productKey}).`,
      userId: input.actorId,
      metadata: {
        organizationId: org.id,
        productKey: body.productKey,
        action: body.action,
        packageCode: body.packageCode,
        periodEndsAt: periodEndsAt?.toISOString() ?? null,
        reason: body.reason,
      },
    });
    if (body.productKey === "erp_juridico") {
      void syncOrganizationToLegispro(org.id).catch(() => undefined);
    }
    await notifyExemption({
      organizationId: org.id,
      productKey: body.productKey,
      event: body.action === "enable" ? "granted" : "revoked",
      periodEndsAt,
      // A idempotência vem do `changed`; o sufixo evita colidir com outra
      // mudança no mesmo instante.
      stamp: `${now.toISOString()}:${randomBytes(4).toString("hex")}`,
    });
  }
  return { changed, view };
}

/**
 * Aviso ao cliente na central de avisos (Feature-060): isenção concedida,
 * encerrada pelo Master ou vencida. Só LegisPro (o Flow está desativado). O
 * motivo escrito pelo Master é interno e NUNCA vai na mensagem. Nunca lança.
 */
async function notifyExemption(input: {
  organizationId: string;
  productKey: SaasProductKey;
  event: "granted" | "revoked" | "expired";
  periodEndsAt?: Date | null;
  stamp: string;
}): Promise<void> {
  if (input.productKey !== "erp_juridico") return;
  const until = input.periodEndsAt
    ? new Intl.DateTimeFormat("pt-BR", {
        dateStyle: "long",
        timeZone: "America/Sao_Paulo",
      }).format(input.periodEndsAt)
    : null;
  const text = {
    granted: {
      title: "Seu acesso foi liberado sem cobrança",
      body: `Sua organização está isenta de cobrança no LegisPro ${until ? `até ${until}` : "sem data final"}. Nenhuma cobrança será gerada enquanto a isenção estiver ativa.`,
    },
    revoked: {
      title: "A isenção de cobrança foi encerrada",
      body: "A isenção de cobrança do LegisPro foi encerrada. Para continuar com o plano, contrate uma assinatura em Plano, extras e serviços. Seus dados foram preservados.",
    },
    expired: {
      title: "Sua isenção de cobrança terminou",
      body: "O prazo da isenção de cobrança do LegisPro terminou. Para continuar com o plano, contrate uma assinatura em Plano, extras e serviços. Seus dados foram preservados.",
    },
  }[input.event];
  try {
    await notifyOrganization(prisma, {
      organizationId: input.organizationId,
      productKey: input.productKey,
      category: "FINANCIAL",
      title: text.title,
      body: text.body,
      dedupKey: `exemption:${input.event}:${input.organizationId}:${input.productKey}:${input.stamp}`,
    });
  } catch {
    // Efeito secundário: a concessão já foi gravada.
  }
}

/**
 * Bug-042: isenção com prazo vencido deixa de valer no banco. O cálculo do
 * direito já a ignora pelo relógio (`repository.ts`); este passo grava o
 * encerramento, com evento de histórico e sync da ponte do LegisPro.
 * Idempotente: pacote já `ended` não volta a ser tocado. Nunca cria cobrança.
 */
export async function expireExemptions(
  now: Date = new Date(),
): Promise<{ expired: number }> {
  const due = await prisma.saasPackageAssignment.findMany({
    where: {
      simulated: true,
      standing: "active",
      periodEndsAt: { not: null, lte: now },
    },
    select: {
      id: true,
      organizationId: true,
      productId: true,
      offerVersionId: true,
      packageCode: true,
      product: { select: { key: true } },
    },
    take: 200,
  });
  let expired = 0;
  for (const row of due) {
    const done = await saasTransaction(prisma, async (tx) => {
      // Condicional ao estado: duas rodadas simultâneas encerram uma vez só.
      const res = await tx.saasPackageAssignment.updateMany({
        where: { id: row.id, standing: "active" },
        data: { standing: "ended" },
      });
      if (res.count === 0) return false;
      await tx.saasGrantEvent.create({
        data: {
          organizationId: row.organizationId,
          productId: row.productId,
          kind: "package_assigned",
          payload: {
            offerVersionId: row.offerVersionId,
            packageCode: row.packageCode,
            standing: "ended",
            simulated: true,
            assignmentId: row.id,
            actorId: "system",
            reason: "prazo da isenção encerrado",
          },
        },
      });
      return true;
    });
    if (!done) continue;
    expired += 1;
    if (row.product.key === "erp_juridico") {
      void syncOrganizationToLegispro(row.organizationId).catch(
        () => undefined,
      );
    }
    await notifyExemption({
      organizationId: row.organizationId,
      productKey: row.product.key as SaasProductKey,
      event: "expired",
      stamp: row.id,
    });
  }
  return { expired };
}
