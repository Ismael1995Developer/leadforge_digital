/**
 * Departamentos/filas do WhatsApp (por espaço).
 * GET  — lista os departamentos do espaço (?space= ou o espaço ativo).
 *        Só ativos, salvo `?includeInactive=1` (tela de gestão). Mesma
 *        permissão do resto do WhatsApp: `spaces ∩ whatsappSpaces`, nunca só
 *        acesso geral ao espaço (ver lib/whatsapp/guard.ts).
 * POST — cria um departamento (admin).
 */

import { type NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { ForbiddenError, handleApiError } from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { isSpaceId } from "@backend/lib/spaces/config";
import { getAllowedWhatsAppSpaceIds } from "@backend/lib/whatsapp/guard";
import {
  createDepartment,
  listDepartments,
} from "@backend/lib/whatsapp/departments/repository";
import { createDepartmentSchema } from "@backend/lib/whatsapp/departments/validation";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const user = await requireAuth();
    const allowed = getAllowedWhatsAppSpaceIds(user);
    const requested = req.nextUrl.searchParams.get("space");

    let space: string;
    if (requested) {
      if (!isSpaceId(requested) || !allowed.includes(requested)) {
        throw new ForbiddenError("Sem acesso a este espaço.");
      }
      space = requested;
    } else {
      const active = await getActiveSpaceId();
      if (!allowed.includes(active)) {
        throw new ForbiddenError("Sem acesso a este espaço.");
      }
      space = active;
    }

    const includeInactive =
      req.nextUrl.searchParams.get("includeInactive") === "1";
    return NextResponse.json({
      departments: await listDepartments(space, { includeInactive }),
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const access = await requireTenantAdmin();
    const parsed = createDepartmentSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const allowed = getAllowedWhatsAppSpaceIds(access.user);
    if (!isSpaceId(parsed.data.space) || !allowed.includes(parsed.data.space)) {
      throw new ForbiddenError("Sem acesso a este espaço.");
    }
    return NextResponse.json(
      {
        department: await createDepartment(parsed.data.space, parsed.data),
      },
      { status: 201 },
    );
  } catch (error) {
    return handleApiError(error);
  }
}
