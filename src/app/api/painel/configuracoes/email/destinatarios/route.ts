/**
 * GET/POST /api/painel/configuracoes/email/destinatarios
 *
 * Lista e cria destinatários de cópia no Space ativo.
 * Query `clientId` (opcional): filtro / escopo de criação em MULTI_CLIENT.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@backend/lib/api";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getSpace } from "@backend/lib/spaces/config";
import {
  createEmailCopyRecipient,
  getSpaceClientScope,
  listEmailCopyRecipientsForMatrix,
} from "@backend/lib/email/copy-recipients";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const createSchema = z.object({
  name: z.string().min(1).max(120),
  email: z.string().min(3).max(254),
  clientId: z.string().nullable().optional(),
  eventKeys: z.array(z.string()).max(40).optional(),
  active: z.boolean().optional(),
});

export async function GET(req: NextRequest) {
  try {
    const { tenantId } = await requireTenantAdmin();
    const space = await getActiveSpaceId();
    const spaceCfg = getSpace(space);
    const clientIdParam = req.nextUrl.searchParams.get("clientId");
    const clientId =
      clientIdParam && clientIdParam.length > 0 ? clientIdParam : null;

    const matrix = await listEmailCopyRecipientsForMatrix(
      tenantId,
      space,
      clientId,
    );

    return NextResponse.json({
      space,
      spaceName: spaceCfg.name,
      clientScope: getSpaceClientScope(space),
      selectedClientId: clientId,
      spaceWide: matrix.spaceWide,
      clientScoped: matrix.clientScoped,
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const { tenantId } = await requireTenantAdmin();
    const space = await getActiveSpaceId();
    const parsed = createSchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: "Dados inválidos." }, { status: 400 });
    }
    const row = await createEmailCopyRecipient(tenantId, space, {
      name: parsed.data.name,
      email: parsed.data.email,
      clientId: parsed.data.clientId,
      eventKeys: parsed.data.eventKeys,
      active: parsed.data.active,
    });
    return NextResponse.json(row, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
