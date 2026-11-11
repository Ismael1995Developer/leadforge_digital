import { prisma } from "@backend/lib/prisma";
import { ForbiddenError } from "@backend/lib/api-errors";
import { getCurrentTenantId } from "@backend/lib/tenant/context";

export interface AiPolicy {
  enabled: boolean;
  autoReplyEnabled: boolean;
  monthlyLimitCents: number | null;
}

/** Kill switch global. Ausente ou diferente de "true" mantém a IA desligada. */
export function isAiGloballyEnabled(): boolean {
  return process.env.AI_FEATURES_ENABLED?.trim().toLowerCase() === "true";
}

/**
 * Auto-resposta requer dois opt-ins: IA global e chave específica. Mesmo com
 * IA habilitada, o padrão continua sendo copiloto/sugestão.
 */
export function isAiAutoReplyGloballyEnabled(): boolean {
  return (
    isAiGloballyEnabled() &&
    process.env.AI_AUTO_REPLY_ENABLED?.trim().toLowerCase() === "true"
  );
}

/**
 * O tenant pertence a uma organização SaaS (Feature-017.2)? IA é da agência:
 * no SaaS só existiria como complemento pré-pago (D16, `aiCents` = 0 em todo
 * pacote), e esse complemento não existe neste ciclo.
 */
async function isSaasOrganizationTenant(tenantId: string): Promise<boolean> {
  return (await prisma.saasOrganization.count({ where: { tenantId } })) > 0;
}

/**
 * Feature-017.4c: tenant de organização SaaS NUNCA tem IA, qualquer que seja a
 * flag do tenant ou o kill switch. A trava vale na política, para uma rota de
 * IA liberada por engano no futuro ou um `aiEnabled` ligado à mão não abrir IA
 * da agência (chave, custo e dado) a um cliente SaaS. A agência segue pela
 * política de sempre.
 */
export async function assertAiAllowed(tenantId?: string): Promise<void> {
  const id = tenantId ?? (await getCurrentTenantId());
  if (await isSaasOrganizationTenant(id)) {
    throw new ForbiddenError("A IA não está disponível no seu plano.");
  }
}

export async function getTenantAiPolicy(tenantId?: string): Promise<AiPolicy> {
  if (!isAiGloballyEnabled()) {
    return {
      enabled: false,
      autoReplyEnabled: false,
      monthlyLimitCents: null,
    };
  }

  const id = tenantId ?? (await getCurrentTenantId());
  if (await isSaasOrganizationTenant(id)) {
    return {
      enabled: false,
      autoReplyEnabled: false,
      monthlyLimitCents: null,
    };
  }
  const tenant = await prisma.tenant.findUnique({
    where: { id },
    select: {
      aiEnabled: true,
      aiAutoReplyEnabled: true,
      aiMonthlyLimitCents: true,
    },
  });
  return {
    enabled: tenant?.aiEnabled ?? false,
    autoReplyEnabled:
      Boolean(tenant?.aiEnabled && tenant.aiAutoReplyEnabled) &&
      isAiAutoReplyGloballyEnabled(),
    monthlyLimitCents: tenant?.aiMonthlyLimitCents ?? null,
  };
}
