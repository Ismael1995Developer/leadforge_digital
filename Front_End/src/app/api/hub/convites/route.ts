import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@backend/lib/auth-guard";
import { createClientHubInvite } from "@backend/lib/client-hub/invite";
import { createInviteSchema } from "@backend/lib/client-hub/validation";
import { hubResponse } from "../respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const me = await requireAdmin();
    const body = createInviteSchema.parse(await req.json().catch(() => null));
    const created = await createClientHubInvite({
      actorId: me.id,
      organizationId: body.organizationId,
      clientId: body.clientId,
    });
    return NextResponse.json(created);
  } catch (error) {
    return hubResponse(error);
  }
}
