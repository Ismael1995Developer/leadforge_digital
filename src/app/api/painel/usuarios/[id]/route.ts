import { NextRequest, NextResponse } from "next/server";
import { handleApiError, ForbiddenError } from "@/lib/api";
import {
  updateUser,
  deleteUser,
  countActiveAdmins,
  getUser,
} from "@/lib/usuarios/repository";
import { updateUserSchema } from "@/lib/usuarios/validation";
import { replaceUserSpaceRoles } from "@/lib/vinculos/repository";
import { userSpaceRolesSchema } from "@/lib/vinculos/validation";
import { requireTenantAdmin } from "@/lib/tenant/ownership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** PATCH /api/painel/usuarios/[id] — edita um usuário (admin). */
export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    await requireTenantAdmin();
    const { id } = await params;
    const body = await req.json();
    const parsed = updateUserSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    // Não permitir rebaixar/desativar o último admin ativo.
    const target = await getUser(id);
    const losingAdmin =
      target?.role === "admin" &&
      ((parsed.data.role && parsed.data.role !== "admin") ||
        parsed.data.active === false);
    if (losingAdmin && (await countActiveAdmins(id)) === 0) {
      throw new ForbiddenError(
        "É necessário manter ao menos um administrador ativo.",
      );
    }

    const user = await updateUser(id, parsed.data);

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

    return NextResponse.json({ user });
  } catch (error) {
    return handleApiError(error);
  }
}

/** DELETE /api/painel/usuarios/[id] — remove um usuário (admin). */
export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const access = await requireTenantAdmin();
    const { id } = await params;
    if (id === access.user.id) {
      throw new ForbiddenError("Você não pode remover a própria conta.");
    }
    const target = await getUser(id);
    if (target?.role === "admin" && (await countActiveAdmins(id)) === 0) {
      throw new ForbiddenError(
        "É necessário manter ao menos um administrador ativo.",
      );
    }
    await deleteUser(id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
