import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import {
  consumeEmailVerificationCode,
  consumeEmailVerificationCodeForUser,
} from "@backend/lib/auth/email-verification-code";
import {
  PENDING_VERIFY_COOKIE,
  readPendingVerify,
} from "@backend/lib/auth/pending-verify-cookie";
import { trustedClientIp } from "@backend/lib/public-origin";
import { consumeSharedRateLimit } from "@backend/lib/rate-limit-store";
import { prisma } from "@backend/lib/prisma";
import {
  CHECKOUT_TICKET_COOKIE,
  CHECKOUT_TICKET_TTL_MS,
  issueCheckoutLoginTicket,
} from "@backend/lib/auth/checkout-ticket";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  // Com o cookie de cadastro pendente (033.C1) o e-mail é dispensável.
  email: z.string().trim().email().max(200).optional(),
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/),
  /**
   * Feature-036: o checkout do LegisPro pede a sessão junto. Só vale com o
   * cookie de cadastro pendente (mesmo navegador); vira um ticket de uso
   * único num cookie httpOnly, trocado por sessão em `signIn("checkout-ticket")`.
   */
  sessao: z.boolean().optional(),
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
  const pendingUserId = readPendingVerify(
    req.cookies.get(PENDING_VERIFY_COOKIE)?.value,
  );
  if (!pendingUserId && !parsed.data.email) {
    return NextResponse.json({ error: INVALID }, { status: 400 });
  }
  const email = (parsed.data.email ?? "").toLowerCase();
  const limitKey = pendingUserId ? `user:${pendingUserId}` : email;
  const byIp = await consumeSharedRateLimit(
    `verify-code-ip:${trustedClientIp(req)}`,
    20,
    15 * 60 * 1000,
  );
  const byEmail = await consumeSharedRateLimit(
    `verify-code:${limitKey}`,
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
    const ok = pendingUserId
      ? await consumeEmailVerificationCodeForUser(
          pendingUserId,
          parsed.data.code,
        )
      : await consumeEmailVerificationCode(email, parsed.data.code);
    if (!ok) return NextResponse.json({ error: INVALID }, { status: 400 });
    if (!pendingUserId || !parsed.data.sessao) {
      return NextResponse.json({ ok: true, sessao: false });
    }
    const ticket = await issueCheckoutLoginTicket(prisma, pendingUserId);
    const res = NextResponse.json({ ok: true, sessao: true });
    res.cookies.set(CHECKOUT_TICKET_COOKIE, ticket, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: Math.floor(CHECKOUT_TICKET_TTL_MS / 1000),
    });
    return res;
  } catch {
    return NextResponse.json(
      { error: "Não foi possível confirmar o e-mail." },
      { status: 500 },
    );
  }
}
