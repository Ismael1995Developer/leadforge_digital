/**
 * POST /api/aprovar-planejamento — resposta pública do Client (token).
 * Sem sessão. Token nunca é logado.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { z } from "zod";
import { respondPlanningApproval } from "@backend/lib/planejamentos/planning-approval";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z
  .object({
    token: z.string().trim().min(20).max(200),
    decision: z.enum(["APPROVE", "REQUEST_CHANGES"]),
    comment: z.string().trim().max(4000).optional().nullable(),
  })
  .strict();

export async function POST(req: NextRequest) {
  try {
    const raw = await req.json().catch(() => ({}));
    const parsed = bodySchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const result = await respondPlanningApproval({
      token: parsed.data.token,
      decision: parsed.data.decision,
      comment: parsed.data.comment,
    });
    return NextResponse.json({
      projectPlanId: result.projectPlanId,
      status: result.status,
      currentStage: result.currentStage,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
