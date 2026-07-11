import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { listUserSpaceRoles } from "@/lib/vinculos/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** GET /api/painel/usuarios/[id]/vinculos — lista os vínculos do usuário (admin). */
export async function GET(_req: Request, { params }: Params) {
  try {
    await requireAdmin();
    const { id } = await params;
    const roles = await listUserSpaceRoles(id);
    return NextResponse.json({ roles });
  } catch (error) {
    return handleApiError(error);
  }
}
