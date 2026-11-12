import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { consumeEmailVerificationCode } from "@backend/lib/auth/email-verification-code";
import { trustedClientIp } from "@backend/lib/public-origin";
import { consumeSharedRateLimit } from "@backend/lib/rate-limit-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  email: z.string().trim().email().max(200),
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/),
});

const INVALID = "Código inválido ou expirado. Peça um novo código.";

/**
 * POST /api/auth/verificar-email/codigo — confirma a posse do e-mail pelo código
 * de 6 dígitos recebido. Qualquer falha responde igual (sem revelar se a conta
 * existe). Limite por IP e por e-mail. Não cria organização, fatura nem tenant.
 */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: INVALID }, { status: 400 });
  }
  const email = parsed.data.email.toLowerCase();
  const byIp = await consumeSharedRateLimit(
    `verify-code-ip:${trustedClientIp(req)}`,
    20,
    15 * 60 * 1000,
  );
  const byEmail = await consumeSharedRateLimit(
    `verify-code:${email}`,
    10,
    15 * 60 * 1000,
  );
  if (!byIp.ok || !byEmail.ok) {
    return NextResponse.json(
      { error: "Muitas tentativas. Tente novamente mais tarde." },
      { status: 429 },
    );
  }
  try {
    const ok = await consumeEmailVerificationCode(email, parsed.data.code);
    if (!ok) return NextResponse.json({ error: INVALID }, { status: 400 });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json(
      { error: "Não foi possível confirmar o e-mail." },
      { status: 500 },
    );
  }
}
