/**
 * POST /api/internal/social-publications/claim-due — o Schedule Trigger do
 * n8n chama isto 1x/min pra reivindicar atomicamente todos os jobs vencidos
 * (AGENDADO, scheduledAt <= agora, dentro do orçamento de tentativas).
 * Autenticação: header `X-N8N-Key` == LEADFORGE_N8N_API_KEY (ver
 * lib/security/n8n-auth.ts). Sempre 200 — array vazio = nada devido.
 */
import { NextRequest, NextResponse } from "next/server";
import { BadRequestError, handleApiError } from "@backend/lib/api";
import { requireN8nApiKey } from "@backend/lib/security/n8n-auth";
import { claimDueJobs } from "@backend/lib/social-publications/repository";
import { buildClaimedJobDTO } from "@backend/lib/social-publications/claimed-job-dto";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

export async function POST(req: NextRequest) {
  try {
    requireN8nApiKey(req);

    const body = (await req.json().catch(() => ({}))) as {
      workerId?: unknown;
      limit?: unknown;
    };

    const workerId =
      typeof body.workerId === "string" && body.workerId.trim()
        ? body.workerId.trim()
        : "n8n-cron";

    let limit = DEFAULT_LIMIT;
    if (body.limit !== undefined) {
      if (
        typeof body.limit !== "number" ||
        !Number.isInteger(body.limit) ||
        body.limit < 1 ||
        body.limit > MAX_LIMIT
      ) {
        throw new BadRequestError(
          `limit deve ser um inteiro entre 1 e ${MAX_LIMIT}.`,
        );
      }
      limit = body.limit;
    }

    const claimed = await claimDueJobs({ limit, workerId });
    const jobs = await Promise.all(claimed.map(buildClaimedJobDTO));

    return NextResponse.json({ jobs });
  } catch (err) {
    return handleApiError(err);
  }
}
