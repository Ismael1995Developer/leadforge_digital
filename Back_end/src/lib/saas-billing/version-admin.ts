/**
 * Entrada administrativa (Master) das transições e das liberações de versão
 * (Feature-015.6.2). A autenticação, o 2FA e o CSRF vêm das rotas
 * (`requireMasterAdmin`, `guardMutation`); aqui há mais uma camada: o autor é
 * conferido de novo e o banco confere pela terceira vez.
 *
 * - Liberação de versão é INACESSÍVEL em produção (a superfície responde 404).
 * - A versão de destino nunca vem do corpo: é o alvo de migração liberado.
 * - Agendar em lote é por organização, cada uma na sua transação.
 */

import { prisma } from "@backend/lib/prisma";
import {
  releaseSignupVersion,
  withdrawSignupRelease,
} from "../saas-catalog/release";
import { assertEnabled, limit } from "./change-service";
import { effectiveSaasBillingMode, type SaasBillingMode } from "./mode";
import { SaasBillingError } from "./types";
import {
  adminReleaseSchema,
  adminTransitionSchema,
  idempotencyKeySchema,
} from "./validation";
import { applyFreeTransition } from "./version-apply";
import {
  cancelTransition,
  scheduleTransition,
  simulateTransitions,
} from "./version-transition";
import { saasTransaction } from "./transaction";

interface Context {
  now: Date;
  /** Modo pedido (testes); em produção o resultado é sempre `off`. */
  mode?: SaasBillingMode;
  env?: Readonly<Record<string, string | undefined>>;
}

export function assertReleaseSurfaceOpen(
  env: Readonly<Record<string, string | undefined>> = process.env,
): void {
  if (env.NODE_ENV === "production") {
    throw new SaasBillingError("BILLING_DISABLED", "indisponível");
  }
}

export async function adminTransitions(
  actorUserId: string,
  input: { body: unknown; idempotencyKey: unknown },
  context: Context,
) {
  const body = adminTransitionSchema.parse(input.body);
  // Produção nunca opera aqui, nem com modo pedido por parâmetro: o modo
  // efetivo é decidido num único ponto. Agendar e cancelar escrevem e exigem a
  // cobrança simulada ligada; simular (leitura) só é recusado em produção.
  if (body.action === "simulate") {
    if (effectiveSaasBillingMode("simulated", context.env) !== "simulated") {
      throw new SaasBillingError("BILLING_DISABLED", "indisponível");
    }
  } else {
    assertEnabled(context.mode, context.env);
  }
  await limit(`saas-transition-admin:${actorUserId}`, 30);

  if (body.action === "simulate") {
    return {
      action: body.action,
      results: await simulateTransitions(prisma, {
        productKey: body.productKey,
        organizationIds: body.organizationIds,
        now: context.now,
      }),
    };
  }

  const requestKey = idempotencyKeySchema.parse(input.idempotencyKey);
  if (body.action === "apply") {
    // Só organização Free (sem assinatura): a aplicação com assinatura nasce da
    // cobrança paga e da vigência, nunca de um pedido manual.
    return {
      action: body.action,
      ...(await applyFreeTransition(prisma, {
        transitionId: body.transitionId,
        actorUserId,
        now: context.now,
      })),
    };
  }
  if (body.action === "cancel") {
    return {
      action: body.action,
      ...(await cancelTransition(prisma, {
        transitionId: body.transitionId,
        actorUserId,
        reason: body.reason,
        requestKey,
        now: context.now,
      })),
    };
  }

  const results = [];
  for (const organizationId of [...new Set(body.organizationIds)]) {
    try {
      const scheduled = await scheduleTransition(prisma, {
        productKey: body.productKey,
        organizationId,
        actorUserId,
        reason: body.reason,
        requestKey,
        now: context.now,
      });
      results.push({
        organizationId,
        outcome: scheduled.created ? ("created" as const) : ("replay" as const),
        ...scheduled,
      });
    } catch (error) {
      if (!(error instanceof SaasBillingError)) throw error;
      // Falha de uma organização não derruba as outras do lote.
      results.push({
        organizationId,
        outcome:
          error.code === "TRANSITION_BLOCKED"
            ? ("blocked" as const)
            : ("error" as const),
        code: error.code,
        details: error.details,
      });
    }
  }
  return { action: body.action, results };
}

export async function adminReleases(
  actorUserId: string,
  input: { body: unknown },
) {
  assertReleaseSurfaceOpen();
  const body = adminReleaseSchema.parse(input.body);
  await limit(`saas-release-admin:${actorUserId}`, 10);
  const row = await saasTransaction(prisma, (tx) =>
    body.action === "release"
      ? releaseSignupVersion(tx, {
          productKey: body.productKey,
          offerVersionId: body.offerVersionId,
          actorUserId,
          reason: body.reason,
          channel: body.channel,
        })
      : withdrawSignupRelease(tx, {
          productKey: body.productKey,
          actorUserId,
          reason: body.reason,
          channel: body.channel,
        }),
  );
  return {
    action: body.action,
    channel: body.channel,
    releaseId: row.id,
    seq: row.seq,
  };
}
