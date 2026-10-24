import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { endMeeting } from "@backend/lib/reunioes/repository";
import { endMeetingSchema } from "@backend/lib/reunioes/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** POST /api/painel/reunioes/[id]/encerrar — encerra e gera as tarefas. */
export async function POST(req: NextRequest, { params }: Params) {
  try {
    const user = await requireAuth();
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const parsed = endMeetingSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const result = await endMeeting(id, parsed.data, user.id);
    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
