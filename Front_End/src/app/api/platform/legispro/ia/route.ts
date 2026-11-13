import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@backend/lib/prisma";
import { consumeSharedRateLimit } from "@backend/lib/rate-limit-store";
import { loadEffectiveRights } from "@backend/lib/saas-catalog/repository";
import { AuthorizedOrganizationScope } from "@backend/lib/saas-catalog/scope";
import {
  listModelsForPackage,
  runSaasAiTask,
  saasAiEnabled,
} from "@backend/lib/saas-ai/gateway";
import { AI_TASKS } from "@backend/lib/saas-ai/tasks";
import { aiTermsAccepted } from "@backend/lib/saas-ai/terms";
import {
  organizationIdFromTenantSlug,
  platformSecretValid,
} from "@backend/lib/saas-legispro-bridge/platform-auth";
import { aiResponse } from "../../../saas/ia/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };
const PRODUCT = "erp_juridico" as const;

function denied() {
  return NextResponse.json(
    { error: "não autorizado" },
    { status: 401, headers: NO_STORE },
  );
}

/** Organização do slug, existente e vinculada ao Legispro; `null` se não. */
async function organizationFor(slug: unknown): Promise<string | null> {
  const id = organizationIdFromTenantSlug(slug);
  if (!id) return null;
  const binding = await prisma.saasOrganizationProduct.findFirst({
    where: { organizationId: id, product: { key: PRODUCT } },
    select: { organizationId: true },
  });
  return binding?.organizationId ?? null;
}

/**
 * Rota de MÁQUINA da ponte Legispro → LeadForge (Feature-027.5), autenticada
 * por `x-platform-secret` (`LEGISPRO_PLATFORM_SECRET`). Sem sessão de usuário:
 * quem decide quem pode usar a IA dentro do escritório é o Legispro; aqui vale
 * a organização (slug `org-<id>`), o plano, os termos e o saldo.
 *
 * GET ?tenantSlug=… — situação para a tela (habilitada, termos, saldo, modelos).
 */
export async function GET(req: NextRequest) {
  try {
    if (!platformSecretValid(req.headers.get("x-platform-secret"))) {
      return denied();
    }
    const organizationId = await organizationFor(
      req.nextUrl.searchParams.get("tenantSlug"),
    );
    if (!organizationId) {
      return NextResponse.json(
        { error: "organização não encontrada" },
        { status: 404, headers: NO_STORE },
      );
    }
    const rights = await loadEffectiveRights(
      prisma,
      AuthorizedOrganizationScope.fromLoadedRow({ id: organizationId }),
      PRODUCT,
      { now: new Date() },
    );
    const [termsAccepted, wallet, models] = await Promise.all([
      aiTermsAccepted(organizationId),
      prisma.saasAiWallet.findUnique({
        where: { organizationId },
        select: { balanceCents: true },
      }),
      listModelsForPackage(rights.packageCode),
    ]);
    return NextResponse.json(
      {
        enabled: saasAiEnabled(),
        termsAccepted,
        balanceCents: wallet?.balanceCents ?? 0,
        models,
      },
      { headers: NO_STORE },
    );
  } catch (error) {
    return aiResponse(error);
  }
}

const runSchema = z
  .object({
    tenantSlug: z.string().max(60),
    task: z.enum(AI_TASKS),
    text: z.string().max(25_000),
    modelRef: z.string().max(40).nullish(),
    requestId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
  })
  .strict();

/**
 * POST — executa UMA tarefa da lista fechada e devolve a proposta. O texto
 * passa direto ao gateway e não é gravado em lugar nenhum.
 */
export async function POST(req: NextRequest) {
  try {
    if (!platformSecretValid(req.headers.get("x-platform-secret"))) {
      return denied();
    }
    const body = runSchema.parse(await req.json().catch(() => null));
    const organizationId = await organizationFor(body.tenantSlug);
    if (!organizationId) {
      return NextResponse.json(
        { error: "organização não encontrada" },
        { status: 404, headers: NO_STORE },
      );
    }
    const limited = await consumeSharedRateLimit(
      `saas-ai-run:${organizationId}`,
      30,
      60_000,
    );
    if (!limited.ok) {
      return NextResponse.json(
        { error: "Muitas solicitações de IA. Aguarde um minuto." },
        { status: 429, headers: NO_STORE },
      );
    }
    const result = await runSaasAiTask({
      organizationId,
      productKey: PRODUCT,
      task: body.task,
      text: body.text,
      modelRef: body.modelRef ?? null,
      requestId: body.requestId,
    });
    return NextResponse.json(result, { headers: NO_STORE });
  } catch (error) {
    return aiResponse(error);
  }
}
