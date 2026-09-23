import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import { listUserSpaceRoles } from "@/lib/vinculos/repository";
import {
  assertCanManage,
  loadTenantMember,
  requireOwnerScope,
} from "@/lib/usuarios/tenant-scope";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * GET /api/painel/usuarios/[id]/vinculos — vínculos do usuário, COM SALÁRIO.
 * Dado financeiro: só de quem é do tenant do ator e que ele pode gerir.
 */
export async function GET(_req: Request, { params }: Params) {
  try {
    const scope = await requireOwnerScope();
    const { id } = await params;
    assertCanManage(scope, await loadTenantMember(scope, id));
    const roles = await listUserSpaceRoles(id);
    return NextResponse.json({ roles });
  } catch (error) {
    return handleApiError(error);
  }
}
