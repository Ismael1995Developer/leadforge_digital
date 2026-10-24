/**
 * GET/PUT/DELETE /api/painel/clientes/[id]/marca — logo de identidade
 * visual do cliente (selo de parceria em e-mail de proposta/contrato/
 * cobrança). Mesmo formato de `/api/painel/marca` (Space), mas isolado por
 * cliente: `requireAuth` + `getClient`/`upsertClientLogo`/`deleteClientLogo`
 * já negam cliente de outro tenant/espaço — mesmo guard de
 * `/api/painel/clientes/[id]/case-imagem`, o precedente mais próximo (outra
 * imagem decorativa presa a um Client).
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  getClientLogoForPanel,
  upsertClientLogo,
  deleteClientLogo,
} from "@backend/lib/marca/client-brand";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const logoData = await getClientLogoForPanel(id);
    return NextResponse.json({ hasLogo: !!logoData, logoData });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PUT(req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const { logoData } = body as { logoData?: string };
    if (!logoData || typeof logoData !== "string") {
      return NextResponse.json(
        { error: "Envie logoData (data URI base64)." },
        { status: 400 },
      );
    }

    await upsertClientLogo(id, logoData);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    await deleteClientLogo(id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
