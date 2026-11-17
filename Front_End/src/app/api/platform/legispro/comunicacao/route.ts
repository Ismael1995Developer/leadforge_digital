import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@backend/lib/prisma";
import { consumeSharedRateLimit } from "@backend/lib/rate-limit-store";
import { listBridgeCommunications } from "@backend/lib/saas-announcements/repository";
import {
  LEGISPRO_PRODUCT_KEY,
  legisproOrganizationForSlug,
} from "@backend/lib/saas-legispro-bridge/organization";
import { platformSecretValid } from "@backend/lib/saas-legispro-bridge/platform-auth";
import { logWarn } from "@backend/lib/observability/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * Rota de MÁQUINA da ponte Legispro → LeadForge (Bug-033): avisos (faixa,
 * cartão, popup) e novidades que a Gestão SaaS publicou para o escritório.
 * Autenticada por `x-platform-secret` (`LEGISPRO_PLATFORM_SECRET`), como a IA
 * (`../ia/route.ts`). Sem sessão de usuário: vale a organização do slug
 * `org-<id>`, vinculada ao Legispro, e o plano DELA no Legispro. Só leitura.
 *
 * GET ?tenantSlug=… → { announcements, news }
 */
export async function GET(req: NextRequest) {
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
    // O Legispro guarda a resposta por alguns minutos; o teto só segura um
    // laço de chamadas, nunca o uso normal.
    const limited = await consumeSharedRateLimit(
      `legispro-comunicacao:${organizationId}`,
      60,
      60_000,
    );
    if (!limited.ok) {
      return NextResponse.json(
        { error: "muitas solicitações" },
        { status: 429, headers: NO_STORE },
      );
    }
    const body = await listBridgeCommunications(prisma, {
      organizationId,
      productKey: LEGISPRO_PRODUCT_KEY,
    });
    return NextResponse.json(body, { headers: NO_STORE });
  } catch (error) {
    await logWarn({
      scope: "saas.legispro.bridge",
      action: "communications_failed",
      message: "Falha ao montar os anúncios do Legispro.",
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
