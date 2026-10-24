import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError, ForbiddenError } from "@backend/lib/api";
import { getSchedule, upsertSchedule } from "@backend/lib/usuarios/repository";
import { scheduleSchema } from "@backend/lib/usuarios/validation";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import {
  assertCanManage as assertMayManageUser,
  loadTenantMember,
  requireAdminScope,
} from "@backend/lib/usuarios/tenant-scope";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** Admin pode ver/editar qualquer horário; colaborador, só o próprio. */
function assertCanManage(
  userRole: string | null | undefined,
  userId: string,
  targetId: string,
) {
  if (userRole !== "admin" && userId !== targetId) {
    throw new ForbiddenError();
  }
}

/**
 * Quando um admin age sobre OUTRA pessoa, ela tem que ser membro do tenant dele
 * (404 igual a "não existe" se não for) — ou conta legada, no tenant padrão: a
 * jornada não é dado sensível, e o legado precisa continuar operável — e, para
 * gravar, gerível por ele (não compartilhada com outro tenant, não Master). O
 * próprio horário não precisa de escopo: quem o edita é a própria conta.
 */
async function assertTargetInTenant(
  meId: string,
  targetId: string,
  write: boolean,
) {
  if (meId === targetId) return;
  const scope = await requireAdminScope();
  const target = await loadTenantMember(scope, targetId, undefined, "read");
  if (write) assertMayManageUser(scope, target);
}

/** GET /api/painel/usuarios/[id]/horario — horário de trabalho do usuário no espaço ativo. */
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const me = await requireAuth();
    const { id } = await params;
    assertCanManage(me.role, me.id, id);
    await assertTargetInTenant(me.id, id, false);
    // Space vem do contexto autenticado (cookie/sessão) — nunca do body/query.
    const space = await getActiveSpaceId();
    const schedule = await getSchedule(id, space);
    return NextResponse.json({ schedule });
  } catch (error) {
    return handleApiError(error);
  }
}

/** PUT /api/painel/usuarios/[id]/horario — define o horário no espaço ativo (admin ou o próprio). */
export async function PUT(req: NextRequest, { params }: Params) {
  try {
    const me = await requireAuth();
    const { id } = await params;
    assertCanManage(me.role, me.id, id);
    await assertTargetInTenant(me.id, id, true);

    const body = await req.json();
    const parsed = scheduleSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    // Space vem do contexto autenticado — nunca aceito do body (scheduleSchema
    // não tem campo `space` de propósito).
    const space = await getActiveSpaceId();
    const schedule = await upsertSchedule(id, space, parsed.data);
    return NextResponse.json({ schedule });
  } catch (error) {
    return handleApiError(error);
  }
}
