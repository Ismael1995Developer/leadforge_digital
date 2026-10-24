/**
 * PUT /api/painel/clientes/:id/postiz/canais — escolhe explicitamente qual
 * conta do grupo Postiz publica num canal. Existe porque um grupo pode ter
 * várias contas da mesma rede (duas Páginas do Facebook, dois perfis do
 * Instagram) e nenhuma pode ser eleita automaticamente.
 *
 * O `externalIntegrationId` do corpo é apenas um candidato: o backend só
 * aceita depois de reencontrá-lo em `/integrations?group=...` do grupo deste
 * cliente, com a rede certa e conectada (ver selectPostizChannelForClient).
 */
import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { requireAdmin } from "@backend/lib/auth-guard";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { selectPostizChannelForClient } from "@backend/lib/social-publications/postiz-repository";
import { PostizProviderError } from "@backend/lib/social-publications/postiz-provider";
import { postizChannelSelectionSchema } from "@backend/lib/social-publications/postiz-validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    await requireAdmin();
    const parsed = postizChannelSelectionSchema.parse(await request.json());
    const { id } = await params;
    const [tenantId, space] = await Promise.all([
      getCurrentTenantId(),
      getActiveSpaceId(),
    ]);

    return NextResponse.json({
      selection: await selectPostizChannelForClient(
        { tenantId, space, clientId: id },
        parsed,
      ),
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
