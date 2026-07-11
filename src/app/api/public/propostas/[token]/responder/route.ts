/**
 * POST /api/public/propostas/[token]/responder — o próprio cliente aceita ou
 * recusa a proposta a partir do link público. O shareToken é a única
 * credencial (mesmo princípio de getProposalByShareToken). Só muta o status
 * se a proposta ainda estiver "SENT" — cliques repetidos (double-click, duas
 * abas) ficam idempotentes e retornam sempre o status real já gravado.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, NotFoundError } from "@/lib/api";
import { isSpaceId } from "@/lib/spaces/config";
import {
  getProposalByShareToken,
  updateProposal,
} from "@/lib/propostas/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({ action: z.enum(["ACCEPT", "DECLINE"]) });

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ token: string }> },
) {
  try {
    const { token } = await params;
    const { action } = bodySchema.parse(await req.json());

    const proposal = await getProposalByShareToken(token);
    if (!proposal) throw new NotFoundError("Proposta não encontrada");

    let status = proposal.status;
    if (status === "SENT") {
      const space = isSpaceId(proposal.space) ? proposal.space : "marketing";
      const updated = await updateProposal(
        proposal.id,
        { status: action === "ACCEPT" ? "ACCEPTED" : "REJECTED" },
        undefined,
        space,
      );
      status = updated.status;
    }

    return NextResponse.json({ status });
  } catch (error) {
    return handleApiError(error);
  }
}
