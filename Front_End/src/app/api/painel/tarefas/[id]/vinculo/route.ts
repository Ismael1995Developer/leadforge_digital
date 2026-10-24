import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { linkTaskToWorkItem } from "@backend/lib/tarefas/link";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const bodySchema = z
  .object({
    ticketId: z.string().trim().min(1).max(40).optional(),
    projectPlanId: z.string().trim().min(1).max(40).optional(),
  })
  .refine((v) => Boolean(v.ticketId) !== Boolean(v.projectPlanId), {
    message: "Informe exatamente um destino: chamado OU projeto.",
  });

/**
 * POST /api/painel/tarefas/[id]/vinculo — vincula, DEPOIS, uma tarefa sem
 * chamado/projeto a um destino (as horas dela passam a ser cobráveis pelas
 * regras do destino). Só administrador por sessão: chave de agente é
 * recusada. Nunca troca um vínculo existente.
 */
export async function POST(req: NextRequest, { params }: Params) {
  try {
    const admin = await requireAdmin();
    const { id } = await params;
    const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const target = parsed.data.ticketId
      ? { ticketId: parsed.data.ticketId }
      : { projectPlanId: parsed.data.projectPlanId as string };
    const result = await linkTaskToWorkItem(id, target, {
      id: admin.id,
      name: admin.name,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return handleApiError(error);
  }
}
