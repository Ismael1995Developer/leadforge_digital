import { NextResponse } from "next/server";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { loadHubHome } from "@backend/lib/client-hub/access";
import { hubResponse } from "../respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const me = await requireSessionAuth();
    return NextResponse.json(await loadHubHome(me.id));
  } catch (error) {
    return hubResponse(error);
  }
}
