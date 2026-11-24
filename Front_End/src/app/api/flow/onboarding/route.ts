import { NextResponse } from "next/server";
import { ForbiddenError, handleApiError } from "@backend/lib/api";
import { withTenantScope } from "@backend/lib/auth-guard";
import { prisma } from "@backend/lib/prisma";
import {
  loadConfiguredOnboarding,
  snoozeOnboarding,
} from "@backend/lib/saas-onboarding/configured";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/flow/onboarding — checklist de primeiros passos (Feature-021.3),
 * derivado de fatos do PRÓPRIO tenant. Liberada a tenant SaaS
 * (`withTenantScope`; lista `rotas-tenant-scoped.txt`). A agência recebe 403.
 */
export async function GET() {
  try {
    return await withTenantScope(async (auth) => {
      if (auth.kind !== "tenant") {
        throw new ForbiddenError("Esta área é do cliente SaaS.");
      }
      return NextResponse.json(
        await loadConfiguredOnboarding(prisma, auth.scope.tenantId),
      );
    });
  } catch (error) {
    return handleApiError(error);
  }
}

/**
 * POST /api/flow/onboarding — "continuar depois" (Feature-052.2): esconde o
 * cartão por alguns dias. Só o tenant da sessão; idempotente.
 */
export async function POST() {
  try {
    return await withTenantScope(async (auth) => {
      if (auth.kind !== "tenant") {
        throw new ForbiddenError("Esta área é do cliente SaaS.");
      }
      return NextResponse.json(
        await snoozeOnboarding(prisma, auth.scope.tenantId),
      );
    });
  } catch (error) {
    return handleApiError(error);
  }
}
