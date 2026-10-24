import { NextRequest, NextResponse } from "next/server";
import { handleApiError, ForbiddenError } from "@backend/lib/api";
import { updateUser, deleteUser } from "@backend/lib/usuarios/repository";
import { updateUserSchema } from "@backend/lib/usuarios/validation";
import { replaceUserSpaceRoles } from "@backend/lib/vinculos/repository";
import { userSpaceRolesSchema } from "@backend/lib/vinculos/validation";
import { requireOwnerScope } from "@backend/lib/usuarios/tenant-scope";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * PATCH /api/painel/usuarios/[id] — edita um usuário DO TENANT do ator.
 * Senha, e-mail, papel e "ativo" são globais à conta: o repositório recusa (404
 * ou 403) alvo de outro tenant, legado, revogado, Master ou compartilhado entre
 * tenants — tudo antes de gravar qualquer coisa.
 */
export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const scope = await requireOwnerScope();
    const { id } = await params;
    const body = await req.json();
    const parsed = updateUserSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    // A regra do "último administrador" mora no repositório, na mesma
    // transação da escrita e por tenant.
    const user = await updateUser(id, parsed.data, scope);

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

/** DELETE /api/painel/usuarios/[id] — remove um usuário DO TENANT do ator. */
export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const scope = await requireOwnerScope();
    const { id } = await params;
    if (id === scope.actorId) {
      throw new ForbiddenError("Você não pode remover a própria conta.");
    }
    await deleteUser(id, scope);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
