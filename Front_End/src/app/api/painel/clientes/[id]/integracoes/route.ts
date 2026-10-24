/**
 * GET/PUT/DELETE /api/painel/clientes/[id]/integracoes — Integrações do cliente
 * (contas Meta/Facebook/Instagram/Google que o motor N8N usa pra identificar a
 * conta do cliente). GET lista; PUT cria/atualiza uma plataforma; DELETE remove
 * uma plataforma (?platform=META_ADS).
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  listIntegrations,
  upsertIntegration,
  deleteIntegration,
} from "@backend/lib/integracoes/repository";
import {
  integrationConnectionTestSchema,
  integrationUpsertSchema,
} from "@backend/lib/integracoes/validation";
import { testAnalyticsConnection } from "@backend/lib/analytics/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const integrations = await listIntegrations(id);
    return NextResponse.json({ integrations });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PUT(req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const body = await req.json();

    const parsed = integrationUpsertSchema.safeParse(body);
    if (!parsed.success) {
      // O card mostra `error`: a primeira mensagem diz o que corrigir (ex.:
      // website id do Umami no formato errado) em vez de "Dados inválidos.".
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message ?? "Dados inválidos.",
          issues: parsed.error.issues,
        },
        { status: 400 },
      );
    }

    const integration = await upsertIntegration(id, parsed.data);
    return NextResponse.json({ integration });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const parsed = integrationConnectionTestSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json({ error: "Dados inválidos." }, { status: 400 });
    }

    const result = await testAnalyticsConnection(id);
    const integrations = await listIntegrations(id);
    return NextResponse.json({ result, integrations });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const platform = req.nextUrl.searchParams.get("platform");
    if (!platform) {
      return NextResponse.json(
        { error: "Informe a plataforma (?platform=)." },
        { status: 400 },
      );
    }
    await deleteIntegration(id, platform);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
