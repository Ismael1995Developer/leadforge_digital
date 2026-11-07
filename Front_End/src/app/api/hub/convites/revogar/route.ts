import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@backend/lib/auth-guard";
import { revokeClientHubInvite } from "@backend/lib/client-hub/invite";
import { revokeInviteSchema } from "@backend/lib/client-hub/validation";
import { hubResponse } from "../../respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const me = await requireAdmin();
    const body = revokeInviteSchema.parse(await req.json().catch(() => null));
    const result = await revokeClientHubInvite({
      actorId: me.id,
      inviteId: body.inviteId,
    });
    return NextResponse.json(result);
  } catch (error) {
    return hubResponse(error);
  }
}
