import { prisma } from "@backend/lib/prisma";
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

export async function getTenantAiPolicy(tenantId?: string): Promise<AiPolicy> {
  if (!isAiGloballyEnabled()) {
    return {
      enabled: false,
      autoReplyEnabled: false,
      monthlyLimitCents: null,
    };
  }

  const id = tenantId ?? (await getCurrentTenantId());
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
