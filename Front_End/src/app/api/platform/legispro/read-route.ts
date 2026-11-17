import { NextRequest, NextResponse } from "next/server";
import type { PrismaClient } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { consumeSharedRateLimit } from "@backend/lib/rate-limit-store";
import { legisproOrganizationForSlug } from "@backend/lib/saas-legispro-bridge/organization";
import { platformSecretValid } from "@backend/lib/saas-legispro-bridge/platform-auth";
import { logWarn } from "@backend/lib/observability/logger";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * Casca das rotas de MÁQUINA somente leitura da ponte Legispro → LeadForge
 * (Feature-041): segredo `x-platform-secret`, organização do slug `org-<id>`
 * vinculada ao Legispro, teto de chamadas e erro genérico (sem detalhe).
 */
export async function legisproReadRoute<T>(
  req: NextRequest,
  name: string,
  load: (db: PrismaClient, organizationId: string) => Promise<T>,
): Promise<NextResponse> {
  if (!platformSecretValid(req.headers.get("x-platform-secret"))) {
    return NextResponse.json(
      { error: "não autorizado" },
      { status: 401, headers: NO_STORE },
    );
  }
  try {
    const organizationId = await legisproOrganizationForSlug(
      prisma,
      req.nextUrl.searchParams.get("tenantSlug"),
    );
    if (!organizationId) {
      return NextResponse.json(
        { error: "organização não encontrada" },
        { status: 404, headers: NO_STORE },
      );
    }
    const limited = await consumeSharedRateLimit(
      `legispro-${name}:${organizationId}`,
      60,
      60_000,
    );
    if (!limited.ok) {
      return NextResponse.json(
        { error: "muitas solicitações" },
        { status: 429, headers: NO_STORE },
      );
    }
    return NextResponse.json(await load(prisma, organizationId), {
      headers: NO_STORE,
    });
  } catch (error) {
    await logWarn({
      scope: "saas.legispro.bridge",
      action: `${name}_failed`,
      message: "Falha ao montar a resposta da ponte do Legispro.",
      metadata: {
        error: error instanceof Error ? error.name : "desconhecido",
      },
    });
    return NextResponse.json(
      { error: "indisponível" },
      { status: 503, headers: NO_STORE },
    );
  }
}
