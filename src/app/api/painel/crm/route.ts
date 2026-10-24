import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { getBoard, createDeal } from "@backend/lib/crm/repository";
import { createDealSchema } from "@backend/lib/crm/validation";
import {
  DEAL_TEMPERATURES,
  type DealTemperature,
} from "@backend/lib/crm/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/painel/crm — funil agrupado por estágio (+ filtros). */
export async function GET(req: NextRequest) {
  try {
    await requireAuth();
    const { searchParams } = new URL(req.url);
    const q = searchParams.get("q")?.trim() || undefined;
    const clientId = searchParams.get("clientId")?.trim() || undefined;
    const assigneeId = searchParams.get("assigneeId")?.trim() || undefined;
    const pipelineId = searchParams.get("pipelineId")?.trim() || undefined;
    const temperatureParam = searchParams.get("temperature");
    const temperature = DEAL_TEMPERATURES.includes(
      temperatureParam as DealTemperature,
    )
      ? (temperatureParam as DealTemperature)
      : undefined;
    const tag = searchParams.get("tag")?.trim() || undefined;
    const source = searchParams.get("source")?.trim() || undefined;
    const nextActionParam = searchParams.get("nextAction");
    const nextAction =
      nextActionParam === "OVERDUE" || nextActionParam === "NONE"
        ? nextActionParam
        : undefined;
    const board = await getBoard(pipelineId, {
      q,
      clientId,
      assigneeId,
      temperature,
      tag,
      source,
      nextAction,
    });
    return NextResponse.json({ board });
  } catch (error) {
    return handleApiError(error);
  }
}

/** POST /api/painel/crm — cria um negócio/lead. */
export async function POST(req: NextRequest) {
  try {
    const user = await requireAuth();
    const body = await req.json();
    const parsed = createDealSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const deal = await createDeal(parsed.data, user.id);
    return NextResponse.json({ deal }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
