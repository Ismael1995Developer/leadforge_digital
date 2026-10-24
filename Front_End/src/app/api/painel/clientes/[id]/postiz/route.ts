import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, requireAuth } from "@backend/lib/auth-guard";
import { ForbiddenError, handleApiError } from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import {
  configurePostizClientMapping,
  listPostizChannelsForClient,
  type PostizClientChannelsDTO,
} from "@backend/lib/social-publications/postiz-repository";
import {
  PostizProvider,
  PostizProviderError,
} from "@backend/lib/social-publications/postiz-provider";
import { postizClientMappingSchema } from "@backend/lib/social-publications/postiz-validation";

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
    // Falta de contratação é um ESTADO da tela, não um erro de acesso: a UI
    // precisa poder dizer "não contratado" em vez de mostrar 403 genérico.
    // O acesso em si continua negado pelas rotas de escrita e pelo publish.
    if (error instanceof ForbiddenError) {
      return NextResponse.json({
        postiz: {
          provider: "LEGACY",
          configured: false,
          enabled: false,
          groupName: null,
          entitlement: "INACTIVE",
          globalConfigured: new PostizProvider().isConfigured(),
          available: false,
          channels: [],
          selections: {},
        } satisfies PostizClientChannelsDTO,
      });
    }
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
