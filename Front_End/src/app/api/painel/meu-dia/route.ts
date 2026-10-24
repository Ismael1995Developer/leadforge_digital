import { NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { getMeuDia } from "@backend/lib/dashboard/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/painel/meu-dia — visão do dia (atrasadas, hoje, próximas ações). */
export async function GET() {
  try {
    await requireAuth();
    const data = await getMeuDia();
    return NextResponse.json(data);
  } catch (error) {
    return handleApiError(error);
  }
}
