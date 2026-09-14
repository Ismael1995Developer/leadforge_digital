import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, requireAuth } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { getActiveSpaceId } from "@/lib/spaces/server";
import { getCurrentTenantId } from "@/lib/tenant/context";
import {
  configurePostizClientMapping,
  listPostizChannelsForClient,
} from "@/lib/social-publications/postiz-repository";
import { PostizProviderError } from "@/lib/social-publications/postiz-provider";
import { postizClientMappingSchema } from "@/lib/social-publications/postiz-validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

async function scope(id: string) {
  const [tenantId, space] = await Promise.all([
    getCurrentTenantId(),
    getActiveSpaceId(),
  ]);
  return { tenantId, space, clientId: id };
}

export async function GET(_request: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    return NextResponse.json({
      postiz: await listPostizChannelsForClient(await scope(id)),
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PUT(request: NextRequest, { params }: Params) {
  try {
    await requireAdmin();
    const parsed = postizClientMappingSchema.parse(await request.json());
    const { id } = await params;
    return NextResponse.json({
      postiz: await configurePostizClientMapping(await scope(id), parsed),
    });
  } catch (error) {
    if (error instanceof PostizProviderError) {
      return NextResponse.json(
        { error: error.message, status: error.code },
        { status: error.code === "BAD_REQUEST" ? 400 : 503 },
      );
    }
    return handleApiError(error);
  }
}
