import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { getDiario, upsertDailyEntries } from "@/lib/campanhas/repository";
import { dailyEntriesUpsertSchema } from "@/lib/campanhas/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** GET — grade do diário (mês da campanha). */
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const diario = await getDiario(id);
    return NextResponse.json({ diario });
  } catch (error) {
    return handleApiError(error);
  }
}

/** PUT — salva (upsert) os lançamentos diários da campanha. */
export async function PUT(req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const body = await req.json();
    const parsed = dailyEntriesUpsertSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const diario = await upsertDailyEntries(id, parsed.data.entries);
    return NextResponse.json({ diario });
  } catch (error) {
    return handleApiError(error);
  }
}
