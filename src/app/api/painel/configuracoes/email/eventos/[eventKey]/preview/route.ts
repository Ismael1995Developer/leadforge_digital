/**
 * GET/POST /api/painel/configuracoes/email/eventos/[eventKey]/preview
 *
 * Preview HTML — SEM SMTP, SEM Ticket real, SEM token.
 * GET: override salvo (ou CODE_RENDERER).
 * POST: rascunho da UI (subjectTemplate/bodyTemplate) sanitizado no render.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@backend/lib/api";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { requireEmailEventKey } from "@backend/lib/email/space-event-config";
import { buildEventEmailPreview } from "@backend/lib/email/templates/render-preview";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ eventKey: string }> };

const draftSchema = z.object({
  subjectTemplate: z.string().max(200).optional(),
  bodyTemplate: z.string().max(50_000).optional(),
});

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { tenantId } = await requireTenantAdmin();
    const space = await getActiveSpaceId();
    const eventKey = requireEmailEventKey((await params).eventKey);

    const preview = await buildEventEmailPreview({
      eventKey,
      tenantId,
      space,
    });

    return NextResponse.json(preview);
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const { tenantId } = await requireTenantAdmin();
    const space = await getActiveSpaceId();
    const eventKey = requireEmailEventKey((await params).eventKey);

    const parsed = draftSchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: "Dados inválidos." }, { status: 400 });
    }

    const draft =
      parsed.data.subjectTemplate !== undefined &&
      parsed.data.bodyTemplate !== undefined
        ? {
            subjectTemplate: parsed.data.subjectTemplate,
            bodyTemplate: parsed.data.bodyTemplate,
          }
        : undefined;

    const preview = await buildEventEmailPreview({
      eventKey,
      tenantId,
      space,
      draft,
    });

    return NextResponse.json(preview);
  } catch (error) {
    return handleApiError(error);
  }
}
