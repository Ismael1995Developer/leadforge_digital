/**
 * GET/PUT/DELETE /api/painel/configuracoes/email/eventos/[eventKey]/template
 *
 * Override de template por Space. Tenant/Space da sessão — nunca do body.
 * Admin obrigatório. Piloto: só ticket.opened. Envio real só com
 * EMAIL_TEMPLATE_OVERRIDES_ENABLED=true.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@backend/lib/api";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { requireEmailEventKey } from "@backend/lib/email/space-event-config";
import {
  clearSpaceEmailTemplateOverride,
  getSpaceEmailTemplateOverride,
  isTemplateOverrideSupported,
  saveSpaceEmailTemplateOverride,
} from "@backend/lib/email/templates/space-template-override";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const putSchema = z.object({
  subjectTemplate: z.string().max(200).optional(),
  bodyTemplate: z.string().max(50_000).optional(),
  restoreDefault: z.boolean().optional(),
});

type Params = { params: Promise<{ eventKey: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { tenantId } = await requireTenantAdmin();
    const space = await getActiveSpaceId();
    const eventKey = requireEmailEventKey((await params).eventKey);
    if (!isTemplateOverrideSupported(eventKey)) {
      return NextResponse.json(
        {
          error: "Override de template ainda não disponível para este evento.",
        },
        { status: 400 },
      );
    }
    const dto = await getSpaceEmailTemplateOverride(tenantId, space, eventKey);
    return NextResponse.json(dto);
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PUT(req: NextRequest, { params }: Params) {
  try {
    const me = await requireTenantAdmin();
    const space = await getActiveSpaceId();
    const eventKey = requireEmailEventKey((await params).eventKey);

    if (!isTemplateOverrideSupported(eventKey)) {
      return NextResponse.json(
        {
          error: "Override de template ainda não disponível para este evento.",
        },
        { status: 400 },
      );
    }

    const parsed = putSchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: "Dados inválidos." }, { status: 400 });
    }

    if (parsed.data.restoreDefault) {
      const dto = await clearSpaceEmailTemplateOverride(
        me.tenantId,
        space,
        eventKey,
      );
      return NextResponse.json(dto);
    }

    if (
      parsed.data.subjectTemplate === undefined ||
      parsed.data.bodyTemplate === undefined
    ) {
      return NextResponse.json(
        { error: "Informe subjectTemplate e bodyTemplate." },
        { status: 400 },
      );
    }

    const dto = await saveSpaceEmailTemplateOverride(
      me.tenantId,
      space,
      eventKey,
      {
        subjectTemplate: parsed.data.subjectTemplate,
        bodyTemplate: parsed.data.bodyTemplate,
      },
      me.user.id,
    );
    return NextResponse.json(dto);
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const { tenantId } = await requireTenantAdmin();
    const space = await getActiveSpaceId();
    const eventKey = requireEmailEventKey((await params).eventKey);
    if (!isTemplateOverrideSupported(eventKey)) {
      return NextResponse.json(
        {
          error: "Override de template ainda não disponível para este evento.",
        },
        { status: 400 },
      );
    }
    const dto = await clearSpaceEmailTemplateOverride(
      tenantId,
      space,
      eventKey,
    );
    return NextResponse.json(dto);
  } catch (error) {
    return handleApiError(error);
  }
}
