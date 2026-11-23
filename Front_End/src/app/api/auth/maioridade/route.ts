import { NextRequest, NextResponse } from "next/server";

import { unstable_update } from "@/auth";
import { handleApiError } from "@backend/lib/api";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { completeAdultDeclaration } from "@backend/lib/auth/adult-declaration";
import { adultCompletionSchema } from "@backend/lib/saas-signup/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/auth/maioridade — Feature-049.4: quem já tinha conta completa a
 * data de nascimento e a declaração de maioridade (ECA Digital). Exige sessão
 * de login (nunca chave de API); o usuário é sempre o da sessão.
 */
export async function POST(req: NextRequest) {
  try {
    const me = await requireSessionAuth();
    const parsed = adultCompletionSchema.safeParse(
      await req.json().catch(() => null),
    );
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Revise os dados." },
        { status: 400 },
      );
    }
    const result = await completeAdultDeclaration({
      userId: me.id,
      birthDate: parsed.data.birthDate,
      now: new Date(),
    });
    switch (result.outcome) {
      case "declared":
      case "already_declared":
        // Renova o cookie de sessão já sem a pendência (o `jwt` relê o banco
        // no gatilho "update"), para o painel abrir sem novo login.
        await unstable_update({});
        return NextResponse.json({ ok: true });
      case "blocked":
        return NextResponse.json(
          { error: result.message, blocked: true },
          { status: 403 },
        );
      case "conflict":
        return NextResponse.json({ error: result.message }, { status: 409 });
      default:
        return NextResponse.json({ error: result.message }, { status: 400 });
    }
  } catch (error) {
    return handleApiError(error);
  }
}
