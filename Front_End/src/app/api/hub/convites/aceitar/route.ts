import { NextRequest, NextResponse } from "next/server";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { acceptClientHubInvite } from "@backend/lib/client-hub/invite";
import { acceptInviteSchema } from "@backend/lib/client-hub/validation";
import { hubResponse } from "../../respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const me = await requireSessionAuth();
    const body = acceptInviteSchema.parse(await req.json().catch(() => null));
    await acceptClientHubInvite({ userId: me.id, token: body.token });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return hubResponse(error);
  }
}
