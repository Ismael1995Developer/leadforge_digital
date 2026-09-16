import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { listUsers, createUser } from "@/lib/usuarios/repository";
import { createUserSchema } from "@/lib/usuarios/validation";
import { replaceUserSpaceRoles } from "@/lib/vinculos/repository";
import { userSpaceRolesSchema } from "@/lib/vinculos/validation";
import { requireTenantAdmin } from "@/lib/tenant/ownership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/painel/usuarios — lista a equipe (admin). */
export async function GET() {
  try {
    await requireAdmin();
    const users = await listUsers();
    return NextResponse.json({ users });
  } catch (error) {
    return handleApiError(error);
  }
}

/** POST /api/painel/usuarios — cria um usuário (admin). */
export async function POST(req: NextRequest) {
  try {
    await requireTenantAdmin();
    const body = await req.json();
    const parsed = createUserSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const user = await createUser(parsed.data);

    if (body.vinculos !== undefined) {
      const parsedVinculos = userSpaceRolesSchema.safeParse(body.vinculos);
      if (!parsedVinculos.success) {
        return NextResponse.json(
          { error: "Vínculos inválidos.", issues: parsedVinculos.error.issues },
          { status: 400 },
        );
      }
      await replaceUserSpaceRoles(user.id, user.name, parsedVinculos.data);
    }

    return NextResponse.json({ user }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
