import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { listMeetings, startMeeting } from "@backend/lib/reunioes/repository";
import { startMeetingSchema } from "@backend/lib/reunioes/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/painel/reunioes — lista reuniões do espaço ativo. */
export async function GET() {
  try {
    await requireAuth();
    const meetings = await listMeetings();
    return NextResponse.json({ meetings });
  } catch (error) {
    return handleApiError(error);
  }
}

/** POST /api/painel/reunioes — inicia uma reunião (cria tarefa-âncora). */
export async function POST(req: NextRequest) {
  try {
    const user = await requireAuth();
    const body = await req.json().catch(() => ({}));
    const parsed = startMeetingSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const result = await startMeeting(parsed.data, user.id, {
      name: user.name,
      email: user.email,
    });
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
