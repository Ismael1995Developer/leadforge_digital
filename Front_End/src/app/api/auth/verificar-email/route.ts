import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { consumeEmailVerificationToken } from "@backend/lib/auth/email-verification";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({ token: z.string().min(10) });

/**
 * POST /api/auth/verificar-email — confirma a posse do e-mail.
 * Não cria organização, promoção, fatura nem tenant.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Link inválido ou expirado. Solicite um novo." },
        { status: 400 },
      );
    }

    const ok = await consumeEmailVerificationToken(parsed.data.token);
    if (!ok) {
      return NextResponse.json(
        { error: "Link inválido ou expirado. Solicite um novo." },
        { status: 400 },
      );
    }

    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json(
      { error: "Não foi possível confirmar o e-mail." },
      { status: 500 },
    );
  }
}
