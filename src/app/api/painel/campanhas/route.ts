import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  listCampaigns,
  createCampaign,
} from "@backend/lib/campanhas/repository";
import { createCampaignSchema } from "@backend/lib/campanhas/validation";
import type { AdPlatform } from "@backend/lib/campanhas/constants";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/painel/campanhas?clientId&year&month[&platform] — lista do mês. */
export async function GET(req: NextRequest) {
  try {
    await requireAuth();
    const { searchParams } = new URL(req.url);
    const clientId = searchParams.get("clientId")?.trim();
    const year = Number(searchParams.get("year"));
    const month = Number(searchParams.get("month"));
    const platformParam = searchParams.get("platform")?.trim();

    if (!clientId || !Number.isFinite(year) || !Number.isFinite(month)) {
      return NextResponse.json(
        { error: "Informe clientId, year e month." },
        { status: 400 },
      );
    }
    const platform =
      platformParam === "FACEBOOK" || platformParam === "GOOGLE"
        ? (platformParam as AdPlatform)
        : undefined;

    const campaigns = await listCampaigns({
      clientId,
      periodYear: year,
      periodMonth: month,
      platform,
    });
    return NextResponse.json({ campaigns });
  } catch (error) {
    return handleApiError(error);
  }
}

/** POST /api/painel/campanhas — cria uma campanha. */
export async function POST(req: NextRequest) {
  try {
    const user = await requireAuth();
    const body = await req.json();
    const parsed = createCampaignSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const campaign = await createCampaign(parsed.data, user.id);
    return NextResponse.json({ campaign }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
