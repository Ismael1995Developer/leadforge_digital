/**
 * Gravação com cota do plano SaaS — Feature-017.3.
 *
 * Camada com efeito (banco, env, trilha) sobre o motor PURO de
 * `lib/saas-entitlements`, que segue sem efeito colateral. Só esta pasta
 * importa o motor (`shadow-mode.test.ts`).
 *
 * Toda operação que AUMENTA consumo (criar negócio, reabrir, adicionar membro,
 * enviar arquivo) passa por aqui. O desenho:
 *
 *  - **Agência** (requisição sem escopo de tenant SaaS): a gravação roda numa
 *    transação comum e o direito SaaS nem é consultado (`loadEffectiveRights`
 *    nunca é chamado). Nada muda para a agência.
 *  - **Tenant SaaS**: numa transação do SaaS, sob lock por (tenant, métrica),
 *    o servidor mede o consumo, resolve o direito da organização e decide.
 *    Contagem, decisão e gravação na MESMA transação: duas criações simultâneas
 *    no teto não passam as duas. A gravação recebe o `tx` — usar outra conexão
 *    aqui esgotaria o pool sob concorrência.
 *  - **Modo** (`mode.ts`): `shadow` (padrão do ciclo) grava e registra o que
 *    seria negado; `enforce` bloqueia; `off` só grava.
 *
 * O registro da sombra vai para a trilha do próprio tenant DEPOIS da
 * transação, só com campos permitidos (`toShadowRecord`): nada de nome,
 * e-mail ou conteúdo.
 */

import type { Prisma } from "@prisma/client";
import { ForbiddenError, PlanLimitError } from "@backend/lib/api-errors";
import { logCommercialEvent } from "@backend/lib/comercial/eventos";
import { prisma } from "@backend/lib/prisma";
import { saasTransaction } from "@backend/lib/saas-billing/transaction";
import { loadEffectiveRights } from "@backend/lib/saas-catalog/repository";
import { AuthorizedOrganizationScope } from "@backend/lib/saas-catalog/scope";
import type {
  EffectiveRights,
  SaasProductKey,
} from "@backend/lib/saas-catalog/types";
import {
  activeTenantScope,
  type TenantScope,
} from "@backend/lib/tenant/scope-store";

import { entitlementsMode } from "./mode";
import {
  OPERATIONS,
  requestFor,
  type OperationKey,
} from "@backend/lib/saas-entitlements/operations";
import { trustedUsage } from "@backend/lib/saas-entitlements/quota";
import {
  runShadow,
  type ShadowRecord,
} from "@backend/lib/saas-entitlements/shadow";
import type { EntitlementDecision } from "@backend/lib/saas-entitlements/types";

type Tx = Prisma.TransactionClient;

/** Rotas tipam a operação por aqui: só esta camada importa o motor. */
export type { OperationKey };

/** Produto do cliente SaaS deste ciclo. */
export const FLOW_PRODUCT_KEY: SaasProductKey = "leadforge_flow";

export interface WithQuotaInput<T> {
  operation: OperationKey;
  /** Quanto a operação acrescenta à métrica (padrão 1). */
  delta?: number;
  /**
   * Consumo atual da métrica da operação, medido no banco DENTRO da
   * transação. Obrigatório quando a operação tem métrica.
   */
  measure?: (tx: Tx, scope: TenantScope) => Promise<number>;
  /** A gravação, sempre com o `tx` recebido. */
  write: (tx: Tx) => Promise<T>;
  now?: Date;
  /**
   * Escopo explícito, para quem NÃO tem sessão (o aceite público de convite):
   * o tenant já foi provado por outro meio (token). Sem isto vale o escopo da
   * requisição, como sempre.
   */
  scope?: TenantScope;
}

function blockFor(decision: EntitlementDecision | null): Error | null {
  if (!decision)
    return new ForbiddenError("Não foi possível validar o seu plano.");
  if (decision.outcome === "allow") return null;
  if (decision.outcome === "read_only")
    return new PlanLimitError("PLAN_READ_ONLY");
  if (decision.reason === "quota_exceeded")
    return new PlanLimitError("PLAN_LIMIT");
  return new ForbiddenError("Este recurso não está disponível no seu plano.");
}

async function recordShadow(
  records: ShadowRecord[],
  operation: OperationKey,
  scope: TenantScope,
) {
  for (const record of records) {
    // Trilha do PRÓPRIO tenant SaaS: código alcançável por rota SaaS nunca
    // escreve no tenant da agência. O Master observa a sombra por consulta.
    await logCommercialEvent({
      tenantId: scope.tenantId,
      space: scope.space,
      type: "saas.entitlement_shadow",
      message: `Sombra: ${operation} seria ${record.outcome} (${record.reason})`,
      metadata: { operation, ...record },
    });
  }
}

/** Organização do tenant e o direito dela agora. Falha vira `null` (decisão falha fechada). */
async function rightsFor(
  db: Tx | typeof prisma,
  scope: TenantScope,
  now: Date,
) {
  const org = await db.saasOrganization.findUnique({
    where: { tenantId: scope.tenantId },
    select: { id: true },
  });
  let rights: EffectiveRights | null = null;
  if (org) {
    try {
      rights = await loadEffectiveRights(
        db,
        AuthorizedOrganizationScope.fromLoadedRow(org),
        FLOW_PRODUCT_KEY,
        { now },
      );
    } catch {
      rights = null;
    }
  }
  return { organizationId: org?.id ?? scope.tenantId, rights };
}

export async function withQuota<T>(input: WithQuotaInput<T>): Promise<T> {
  const scope = input.scope ?? activeTenantScope();
  if (!scope) {
    // Agência: sem motor, sem direito SaaS.
    return prisma.$transaction((tx) => input.write(tx));
  }

  const mode = entitlementsMode();
  if (mode === "off") return saasTransaction(prisma, (tx) => input.write(tx));

  const spec: { metric?: string; module: string } = OPERATIONS[input.operation];
  const now = input.now ?? new Date();
  const records: ShadowRecord[] = [];
  let blocked: Error | null = null;

  try {
    return await saasTransaction(prisma, async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`saas-quota:${scope.tenantId}:${spec.metric ?? spec.module}`})::bigint)`;

      const { organizationId, rights } = await rightsFor(tx, scope, now);

      const usage =
        spec.metric && input.measure
          ? trustedUsage(
              spec.metric,
              await input.measure(tx, scope),
              "db_count",
            )
          : undefined;

      const result = runShadow(
        { kind: "saas", organizationId, rights, rightsAsOf: now },
        requestFor(input.operation, {
          ...(input.delta !== undefined ? { delta: input.delta } : {}),
          ...(usage ? { usage } : {}),
        }),
        { now },
        (record) => {
          if (record.outcome !== "allow") records.push(record);
        },
      );

      if (mode === "enforce") {
        blocked = blockFor(result.failed ? null : result.decision);
        if (blocked) throw blocked;
      }
      return input.write(tx);
    });
  } finally {
    // Depois da transação (commit ou rollback), fora da conexão dela.
    if (records.length > 0) {
      await recordShadow(records, input.operation, scope);
    }
  }
}

/**
 * Checagem de plano para operação SEM métrica (ex.: configurar funil): exige
 * o módulo e `write` e respeita "só leitura" (D42). Sem transação nem lock —
 * não há consumo a contar. Agência: não faz nada. Mesmo modo do `withQuota`.
 */
export async function assertPlanAllows(
  operation: OperationKey,
  now: Date = new Date(),
): Promise<void> {
  const scope = activeTenantScope();
  if (!scope) return;
  const spec: { module: string; metric?: string } = OPERATIONS[operation];
  if (spec.metric) {
    // Operação que consome cota precisa da contagem na transação.
    throw new Error(`${operation} tem métrica: use withQuota`);
  }
  const mode = entitlementsMode();
  if (mode === "off") return;

  const { organizationId, rights } = await rightsFor(prisma, scope, now);
  const records: ShadowRecord[] = [];
  const result = runShadow(
    { kind: "saas", organizationId, rights, rightsAsOf: now },
    requestFor(operation),
    { now },
    (record) => {
      if (record.outcome !== "allow") records.push(record);
    },
  );
  if (records.length > 0) await recordShadow(records, operation, scope);
  if (mode === "enforce") {
    const blocked = blockFor(result.failed ? null : result.decision);
    if (blocked) throw blocked;
  }
}
