/**
 * GET /api/painel/contratos/[id]/versoes — histórico de versões de um
 * contrato (§15). Ver lib/contratos/versioning.listContractVersions.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { listContractVersions } from "@/lib/contratos/versioning";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const versions = await listContractVersions(id);
    return NextResponse.json({ versions });
  } catch (error) {
    return handleApiError(error);
  }
}
