/**
 * Departamentos/filas do WhatsApp (por espaço).
 * GET  — lista os departamentos do espaço (?space= ou o espaço ativo).
 *        Só ativos, salvo `?includeInactive=1` (tela de gestão). Qualquer
 *        usuário com acesso ao espaço.
 * POST — cria um departamento (admin).
 */

import { type NextRequest, NextResponse } from "next/server";
import { requireAuth, requireAdmin } from "@/lib/auth-guard";
import { ForbiddenError, handleApiError } from "@/lib/api";
import { getActiveSpaceId, getAllowedSpaceIds } from "@/lib/spaces/server";
import { isSpaceId } from "@/lib/spaces/config";
import {
  createDepartment,
  listDepartments,
} from "@/lib/whatsapp/departments/repository";
import { createDepartmentSchema } from "@/lib/whatsapp/departments/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await requireAuth();
    const allowed = await getAllowedSpaceIds();
    const requested = req.nextUrl.searchParams.get("space");

    let space: string;
    if (requested) {
      if (!isSpaceId(requested) || !allowed.includes(requested)) {
        throw new ForbiddenError("Sem acesso a este espaço.");
      }
      space = requested;
    } else {
      space = await getActiveSpaceId();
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
    await requireAdmin();
    const parsed = createDepartmentSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const allowed = await getAllowedSpaceIds();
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
