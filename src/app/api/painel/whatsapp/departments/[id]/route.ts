/**
 * PATCH/DELETE de um departamento (admin). `?space=` identifica o espaço
 * dono do registro — DELETE arquiva (nunca apaga, preserva o histórico das
 * conversas que já usam o slug).
 */

import { type NextRequest, NextResponse } from "next/server";
import { type AuthUser } from "@backend/lib/auth-guard";
import {
  BadRequestError,
  ForbiddenError,
  handleApiError,
} from "@backend/lib/api";
import { isSpaceId } from "@backend/lib/spaces/config";
import { getAllowedWhatsAppSpaceIds } from "@backend/lib/whatsapp/guard";
import {
  archiveDepartment,
  updateDepartment,
} from "@backend/lib/whatsapp/departments/repository";
import { updateDepartmentSchema } from "@backend/lib/whatsapp/departments/validation";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

function resolveSpace(req: NextRequest, user: AuthUser): string {
  const requested = req.nextUrl.searchParams.get("space");
  const allowed = getAllowedWhatsAppSpaceIds(user);
  if (!isSpaceId(requested) || !allowed.includes(requested)) {
    if (!requested) throw new BadRequestError("Informe o espaço (?space=).");
    throw new ForbiddenError("Sem acesso a este espaço.");
  }
  return requested;
}

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const access = await requireTenantAdmin();
    const space = resolveSpace(req, access.user);
    const { id } = await params;
    const parsed = updateDepartmentSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    return NextResponse.json({
      department: await updateDepartment(space, id, parsed.data),
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  try {
    const access = await requireTenantAdmin();
    const space = resolveSpace(req, access.user);
    const { id } = await params;
    return NextResponse.json({
      department: await archiveDepartment(space, id),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
