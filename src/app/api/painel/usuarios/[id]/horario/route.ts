import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { handleApiError, ForbiddenError } from "@/lib/api";
import { getSchedule, upsertSchedule } from "@/lib/usuarios/repository";
import { scheduleSchema } from "@/lib/usuarios/validation";
import { getActiveSpaceId } from "@/lib/spaces/server";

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

/** GET /api/painel/usuarios/[id]/horario — horário de trabalho do usuário no espaço ativo. */
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const me = await requireAuth();
    const { id } = await params;
    assertCanManage(me.role, me.id, id);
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
