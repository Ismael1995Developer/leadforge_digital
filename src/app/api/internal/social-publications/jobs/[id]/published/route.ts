/**
 * PATCH /api/internal/social-publications/jobs/:id/published — callback de
 * SUCESSO do n8n após publicar na Meta Graph API. Autenticação: header
 * `X-N8N-Key` == LEADFORGE_N8N_API_KEY. Idempotente (mesma idempotencyKey +
 * job já PUBLICADO devolve 200 sem reprocessar) e valida que
 * publicationId/platform do corpo batem com o job (nunca confia só no id da
 * URL). Contrato do payload em docs/n8n/README.md.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@backend/lib/api";
import { requireN8nApiKey } from "@backend/lib/security/n8n-auth";
import { markJobPublished } from "@backend/lib/social-publications/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({
  publicationId: z.string().min(1),
  platform: z.enum(["FACEBOOK", "INSTAGRAM"]),
  externalId: z.string().max(255).optional(),
  containerId: z.string().max(255).nullable().optional(),
  // Extensão não-padrão ao contrato pedido: o n8n tem o permalink real da
  // resposta da Graph API — deixamos opcional pra não quebrar quem ainda não
  // manda (a OS não tenta construir a URL a partir do externalId).
  permalinkUrl: z.string().url().max(500).nullable().optional(),
  publishedAt: z.string().datetime(),
  idempotencyKey: z.string().min(1),
  metaResponse: z.unknown().optional(),
});

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    requireN8nApiKey(req);
    const { id } = await params;
    const body = bodySchema.parse(await req.json());

    const job = await markJobPublished({
      jobId: id,
      publicationId: body.publicationId,
      platform: body.platform,
      idempotencyKey: body.idempotencyKey,
      externalId: body.externalId ?? null,
      containerId: body.containerId ?? null,
      permalinkUrl: body.permalinkUrl ?? null,
      publishedAt: new Date(body.publishedAt),
      metaResponse: body.metaResponse,
    });

    return NextResponse.json({ ok: true, job });
  } catch (err) {
    return handleApiError(err);
  }
}
