import { NextRequest, NextResponse } from "next/server";
import {
  PENDING_VERIFY_COOKIE,
  readPendingVerify,
} from "@backend/lib/auth/pending-verify-cookie";
import { prisma } from "@backend/lib/prisma";
import { trustedClientIp } from "@backend/lib/public-origin";
import { sendVerificationEmail } from "@backend/lib/saas-signup/verification-email";
import { consumeSharedRateLimit } from "@backend/lib/rate-limit-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/auth/verificar-email/reenviar — resposta genérica. */
export async function POST(req: NextRequest) {
  const generic = NextResponse.json({ ok: true });
  if (
    !(
      await consumeSharedRateLimit(
        `verify-email-ip:${trustedClientIp(req)}`,
        5,
        15 * 60 * 1000,
      )
    ).ok
  ) {
    return NextResponse.json(
      { error: "Muitas tentativas. Tente novamente mais tarde." },
      { status: 429 },
    );
  }

  try {
    // 033.C1: o vínculo do servidor (cookie) vale mais que o e-mail da aba.
    const pendingUserId = readPendingVerify(
      req.cookies.get(PENDING_VERIFY_COOKIE)?.value,
    );
    const body = await req.json().catch(() => ({}));
    const email = String(body?.email ?? "")
      .trim()
      .toLowerCase();
    const limitKey = pendingUserId ? `user:${pendingUserId}` : email;
    if (!limitKey) return generic;
    if (
      !(
        await consumeSharedRateLimit(
          `verify-email:${limitKey}`,
          3,
          60 * 60 * 1000,
        )
      ).ok
    ) {
      return generic;
    }

    const user = await prisma.user.findUnique({
      where: pendingUserId ? { id: pendingUserId } : { email },
      select: { id: true, email: true, emailVerifiedAt: true },
    });
    if (!user || user.emailVerifiedAt) return generic;

    await sendVerificationEmail(user.id);
    return generic;
  } catch {
    return generic;
  }
}
