import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { sendEditorialReminders } from "@backend/lib/calendario-editorial/reminders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const secret = process.env.CRON_SECRET;
    if (!secret) {
      return NextResponse.json(
        { error: "Lembretes desativados: CRON_SECRET não configurado." },
        { status: 503 },
      );
    }
    const provided = req.headers.get("x-cron-secret");
    if (!provided || provided !== secret) {
      return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
    }

    const result = await sendEditorialReminders();
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
