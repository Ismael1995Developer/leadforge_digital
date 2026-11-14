import { NextRequest, NextResponse } from "next/server";

import { trustedClientIp } from "@backend/lib/public-origin";
import { consumeSharedRateLimit } from "@backend/lib/rate-limit-store";
import { verifyTurnstile } from "@backend/lib/turnstile";
import {
  publicSignupEnabled,
  SIGNUP_ACK,
  SIGNUP_RATE_MESSAGE,
  SIGNUP_REFUSED_MESSAGE,
  signupTurnstileConfigured,
} from "@backend/lib/saas-signup/access";
import { prisma } from "@backend/lib/prisma";
import { currentSignupRelease } from "@backend/lib/saas-catalog/release";
import {
  resolveSignupProduct,
  SIGNUP_PRODUCT_KEY,
} from "@backend/lib/saas-signup/products";
import { registerPublicSignup } from "@backend/lib/saas-signup/repository";
import { sendVerificationEmail } from "@backend/lib/saas-signup/verification-email";
import { signupBodySchema } from "@backend/lib/saas-signup/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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

  // Produto do cadastro (Feature-032.3). O schema já recusou valor fora da
  // lista fechada (400); aqui só sai o produto canônico (`legispro` → erp).
  const resolved = resolveSignupProduct(parsed.data.produto);
  if (!resolved.ok) {
    return NextResponse.json({ error: "Produto inválido." }, { status: 400 });
  }
  const productKey = resolved.productKey;

  try {
    // Produto escolhido (não o padrão) sem versão liberada: não cria usuário
    // nem rascunho. O cadastro do Flow segue como sempre (confere no concluir).
    if (
      productKey !== SIGNUP_PRODUCT_KEY &&
      !(await currentSignupRelease(prisma, productKey))
    ) {
      return NextResponse.json(
        {
          error:
            "Ainda não há uma versão publicada para criar a organização. Nada foi concedido.",
        },
        { status: 409 },
      );
    }
    const result = await registerPublicSignup({
      ...parsed.data,
      productKey,
    });
    const userId =
      result.outcome === "created" ? result.userId : result.resendUserId;
    if (userId) {
      await sendVerificationEmail(userId);
    }
    return NextResponse.json(SIGNUP_ACK);
  } catch {
    return NextResponse.json(
      { error: "Não foi possível concluir o cadastro." },
      { status: 500 },
    );
  }
}
