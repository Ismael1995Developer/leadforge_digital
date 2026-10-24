import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { listUsers, createUser } from "@backend/lib/usuarios/repository";
import { createUserSchema } from "@backend/lib/usuarios/validation";
import { replaceUserSpaceRoles } from "@backend/lib/vinculos/repository";
import { userSpaceRolesSchema } from "@backend/lib/vinculos/validation";
import {
  requireAdminScope,
  requireOwnerScope,
} from "@backend/lib/usuarios/tenant-scope";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/painel/usuarios — lista a equipe DO TENANT (admin). */
export async function GET() {
  try {
    const scope = await requireAdminScope();
    const users = await listUsers(scope);
    return NextResponse.json({ users });
  } catch (error) {
    return handleApiError(error);
  }
}

/**
 * POST /api/painel/usuarios — cria um usuário (dono da conta ou Master).
 *
 * O tenant da conta nova é o do contexto administrativo — o do próprio dono, ou
 * o alvo que o Master escolheu e o servidor conferiu. NUNCA vem do corpo:
 * `createUserSchema` descarta chave desconhecida, então um `tenantId` enviado é
 * ignorado.
 */
export async function POST(req: NextRequest) {
  try {
    // Tenant provado no banco, uma vez, na borda (ver `tenant-scope.ts`).
    const scope = await requireOwnerScope();
    const body = await req.json();
    const parsed = createUserSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const user = await createUser(parsed.data, { tenantId: scope.tenantId });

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
