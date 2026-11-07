import { NextRequest, NextResponse } from "next/server";

import { createEmailVerificationToken } from "@backend/lib/auth/email-verification";
import { sendEmail } from "@backend/lib/email/sender";
import { prisma } from "@backend/lib/prisma";
import {
  authorizedEmailOrigin,
  trustedClientIp,
} from "@backend/lib/public-origin";
import { consumeSharedRateLimit } from "@backend/lib/rate-limit-store";
import { verifyTurnstile } from "@backend/lib/turnstile";
import {
  publicSignupEnabled,
  SIGNUP_ACK,
  SIGNUP_RATE_MESSAGE,
  SIGNUP_REFUSED_MESSAGE,
  signupTurnstileConfigured,
} from "@backend/lib/saas-signup/access";
import { registerPublicSignup } from "@backend/lib/saas-signup/repository";
import { signupBodySchema } from "@backend/lib/saas-signup/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function verificationEmailHtml(link: string): string {
  return `<p>Confirme seu e-mail no LeadForge OS. O link vale por 24 horas.</p><p><a href="${link}">Confirmar e-mail</a></p>`;
}

async function sendVerification(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true },
  });
  if (!user) return;
  const base = authorizedEmailOrigin();
  if (!base) return;
  const token = await createEmailVerificationToken(userId);
  await sendEmail({
    to: user.email,
    subject: "Confirme seu e-mail — LeadForge OS",
    html: verificationEmailHtml(`${base}/verificar-email?token=${token}`),
    senderProfile: "NO_REPLY",
  });
}

/** POST /api/auth/cadastro — conta pendente. Desligado, responde 404. */
export async function POST(req: NextRequest) {
  if (!publicSignupEnabled()) {
    return NextResponse.json({ error: "Não encontrado." }, { status: 404 });
  }

  const body = await req.json().catch(() => null);
  const parsed = signupBodySchema.safeParse(body);
  if (!parsed.success) {
    const message =
      parsed.error.issues[0]?.message ?? "Revise os dados e tente de novo.";
    return NextResponse.json({ error: message }, { status: 400 });
  }

  const email = parsed.data.email;
  const ip = trustedClientIp(req);
  const remoteIp = ip === "direct" || ip === "untrusted" ? undefined : ip;
  if (
    !(await consumeSharedRateLimit(`signup-ip:${ip}`, 5, 15 * 60 * 1000)).ok ||
    !(await consumeSharedRateLimit(`signup-email:${email}`, 3, 60 * 60 * 1000))
      .ok
  ) {
    return NextResponse.json({ error: SIGNUP_RATE_MESSAGE }, { status: 429 });
  }

  if (
    !signupTurnstileConfigured() ||
    !(await verifyTurnstile(parsed.data.turnstileToken, remoteIp))
  ) {
    return NextResponse.json(
      { error: SIGNUP_REFUSED_MESSAGE },
      { status: 403 },
    );
  }

  try {
    const result = await registerPublicSignup(parsed.data);
    const userId =
      result.outcome === "created" ? result.userId : result.resendUserId;
    if (userId) {
      await sendVerification(userId).catch(() => undefined);
    }
    return NextResponse.json(SIGNUP_ACK);
  } catch {
    return NextResponse.json(
      { error: "Não foi possível concluir o cadastro." },
      { status: 500 },
    );
  }
}
