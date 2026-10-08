/**
 * GET /api/painel/clientes/[id]/bolten/projects — projetos da conta Bolten
 * disponíveis para vínculo (somente leitura na Bolten). Admin.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { listBoltenProjectsForClient } from "@/lib/integracoes/bolten-link";
import { boltenScope } from "../scope";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: NextRequest, { params }: Params) {
  try {
    await requireAdmin();
    const { id } = await params;
    return NextResponse.json(
      await listBoltenProjectsForClient(await boltenScope(id)),
    );
  } catch (error) {
    return handleApiError(error);
  }
}
