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
  }
  return { changed, view };
}
