import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireMasterAdmin } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { AiWalletError, applyAiLedgerEntry } from "@backend/lib/saas-ai/wallet";
import { guardMutation } from "../../../../../assinaturas/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z
  .object({
    amountCents: z.number().int().min(-10_000_000).max(10_000_000),
    reason: z.string().trim().min(10).max(300),
  })
  .strict()
  .refine((v) => v.amountCents !== 0, "valor zero");

/**
 * Ajuste manual do saldo de IA pelo Master (027.2): crédito de cortesia ou
 * correção, sempre com motivo e `Idempotency-Key` (duplo clique não lança
 * duas vezes). Nunca deixa o saldo negativo.
 */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ organizationId: string }> },
) {
  try {
    guardMutation(req);
    const me = await requireMasterAdmin();
    const { organizationId } = await context.params;
    const key = req.headers.get("idempotency-key") ?? "";
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(key)) {
      return NextResponse.json(
        { error: "Chave de idempotência ausente." },
        { status: 400 },
      );
    }
    const parsed = bodySchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Informe o valor (diferente de zero) e o motivo." },
        { status: 400 },
      );
    }
    const result = await applyAiLedgerEntry({
      organizationId,
      kind: "adjustment",
      amountCents: parsed.data.amountCents,
      idempotencyKey: `adj:${organizationId}:${key}`,
      reason: parsed.data.reason,
      actorUserId: me.id,
    });
    return NextResponse.json(result, { status: result.created ? 201 : 200 });
  } catch (error) {
    if (error instanceof AiWalletError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status },
      );
    }
    return handleApiError(error);
  }
}
