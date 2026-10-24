/**
 * GET/PUT/DELETE /api/painel/configuracoes/email/destinatarios-principais
 *
 * Destinatário PRINCIPAL funcional por Client (Etapa 12).
 * Admin only. tenant da sessão + space ativo. clientId validado no Space.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@backend/lib/api";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getSpace } from "@backend/lib/spaces/config";
import {
  clearClientFunctionalRecipient,
  listClientFunctionalRecipientsForClient,
  upsertClientFunctionalRecipient,
} from "@backend/lib/email/functional-recipients";
import { listEmailFunctionalPurposes } from "@backend/lib/email/functional-purposes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const putSchema = z.object({
  clientId: z.string().min(1).max(60),
  purpose: z.string().min(1).max(40),
  email: z.string().min(3).max(254),
  name: z.string().max(120).nullable().optional(),
});

export async function GET(req: NextRequest) {
  try {
    const { tenantId } = await requireTenantAdmin();
    const space = await getActiveSpaceId();
    const spaceCfg = getSpace(space);
    const clientId = req.nextUrl.searchParams.get("clientId")?.trim() || "";

    if (!clientId) {
      return NextResponse.json({
        space,
        spaceName: spaceCfg.name,
        clientScope: spaceCfg.clientScope,
        registry: listEmailFunctionalPurposes().map(({ purpose, meta }) => ({
          purpose,
          label: meta.label,
          status: meta.status,
          primaryOverrideAllowed: meta.primaryOverrideAllowed,
          blockedNote: meta.blockedNote ?? null,
          description: meta.description,
        })),
        client: null,
      });
    }

    const snap = await listClientFunctionalRecipientsForClient(
      tenantId,
      space,
      clientId,
    );

    return NextResponse.json({
      space,
      spaceName: spaceCfg.name,
      clientScope: spaceCfg.clientScope,
      registry: listEmailFunctionalPurposes().map(({ purpose, meta }) => ({
        purpose,
        label: meta.label,
        status: meta.status,
        primaryOverrideAllowed: meta.primaryOverrideAllowed,
        blockedNote: meta.blockedNote ?? null,
        description: meta.description,
      })),
      client: snap,
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const { tenantId, user } = await requireTenantAdmin();
    const space = await getActiveSpaceId();
    const parsed = putSchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: "Dados inválidos." }, { status: 400 });
    }
    const row = await upsertClientFunctionalRecipient(tenantId, space, {
      clientId: parsed.data.clientId,
      purpose: parsed.data.purpose,
      email: parsed.data.email,
      name: parsed.data.name,
      actorId: user.id,
    });
    return NextResponse.json(row);
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const { tenantId, user } = await requireTenantAdmin();
    const space = await getActiveSpaceId();
    const clientId = req.nextUrl.searchParams.get("clientId")?.trim() || "";
    const purpose = req.nextUrl.searchParams.get("purpose")?.trim() || "";
    if (!clientId || !purpose) {
      return NextResponse.json(
        { error: "Informe clientId e purpose." },
        { status: 400 },
      );
    }
    await clearClientFunctionalRecipient(tenantId, space, {
      clientId,
      purpose,
      actorId: user.id,
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
