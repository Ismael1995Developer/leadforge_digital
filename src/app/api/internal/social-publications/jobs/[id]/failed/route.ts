/**
 * PATCH /api/internal/social-publications/jobs/:id/failed — callback de FALHA
 * do n8n. Autenticação: header `X-N8N-Key` == LEADFORGE_N8N_API_KEY. A OS
 * reclassifica `retryable` a partir de `metaStatusCode` quando presente (não
 * confia cegamente no que o n8n reporta — ver isRetryableHttpError) e
 * reagenda automaticamente se ainda houver orçamento de tentativas; senão
 * marca FALHA (exige correção manual/retry). Contrato em docs/n8n/README.md.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@backend/lib/api";
import { requireN8nApiKey } from "@backend/lib/security/n8n-auth";
import { markJobFailed } from "@backend/lib/social-publications/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({
  publicationId: z.string().min(1),
  platform: z.enum(["FACEBOOK", "INSTAGRAM"]),
  errorCode: z.string().min(1).max(120),
  errorMessage: z.string().min(1).max(1000),
  retryable: z.boolean(),
  metaStatusCode: z.number().int().optional(),
  failedAt: z.string().datetime(),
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

    const job = await markJobFailed({
      jobId: id,
      publicationId: body.publicationId,
      platform: body.platform,
      idempotencyKey: body.idempotencyKey,
      errorCode: body.errorCode,
      errorMessage: body.errorMessage,
      retryable: body.retryable,
      metaStatusCode: body.metaStatusCode ?? null,
      failedAt: new Date(body.failedAt),
      metaResponse: body.metaResponse,
    });

    return NextResponse.json({ ok: true, job });
  } catch (err) {
    return handleApiError(err);
  }
}
