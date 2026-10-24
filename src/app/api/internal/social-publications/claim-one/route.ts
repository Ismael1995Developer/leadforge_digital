/**
 * POST /api/internal/social-publications/claim-one — o Webhook Trigger
 * manual do n8n ("Executar agora", teste, reprocessamento) chama isto pra
 * reivindicar UM job específico. Autenticação: header `X-N8N-Key` ==
 * LEADFORGE_N8N_API_KEY. Nunca devolve um job já publicado/em processamento —
 * é o compare-and-swap atômico de claimOneJob que garante isso (previne
 * duplo-clique e corrida com o claim-due, ver repository.ts).
 */
import { NextRequest, NextResponse } from "next/server";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
  handleApiError,
} from "@backend/lib/api";
import { prisma } from "@backend/lib/prisma";
import { requireN8nApiKey } from "@backend/lib/security/n8n-auth";
import { claimOneJob } from "@backend/lib/social-publications/repository";
import { buildClaimedJobDTO } from "@backend/lib/social-publications/claimed-job-dto";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function POST(req: NextRequest) {
  try {
    requireN8nApiKey(req);

    const body = (await req.json().catch(() => null)) as {
      jobId?: unknown;
      workerId?: unknown;
    } | null;
    if (!body || typeof body.jobId !== "string" || !body.jobId.trim()) {
      throw new BadRequestError("jobId é obrigatório.");
    }
    const workerId =
      typeof body.workerId === "string" && body.workerId.trim()
        ? body.workerId.trim()
        : "n8n-webhook";

    const claimed = await claimOneJob({ jobId: body.jobId, workerId });
    if (!claimed) {
      const exists = await prisma.socialPublicationJob.findUnique({
        where: { id: body.jobId },
        select: { id: true },
      });
      if (!exists) throw new NotFoundError("Job de publicação não encontrado.");
      throw new ConflictError(
        "Job não está disponível para reivindicação (já reivindicado, concluído ou tentativas esgotadas).",
      );
    }

    const job = await buildClaimedJobDTO(claimed);
    return NextResponse.json({ job });
  } catch (err) {
    return handleApiError(err);
  }
}
