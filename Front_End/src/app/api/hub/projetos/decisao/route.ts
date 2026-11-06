import { NextRequest, NextResponse } from "next/server";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { decideHubDelivery } from "@backend/lib/client-hub/decisions";
import { decisionSchema } from "@backend/lib/client-hub/validation";
import { hubResponse } from "../../respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const me = await requireSessionAuth();
    const body = decisionSchema.parse(await req.json().catch(() => null));
    const decision = await decideHubDelivery({ userId: me.id, body });
    return NextResponse.json(decision);
  } catch (error) {
    return hubResponse(error);
  }
}
