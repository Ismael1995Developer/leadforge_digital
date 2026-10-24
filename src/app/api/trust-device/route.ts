/**
 * POST /api/trust-device — marca o dispositivo atual como confiável por 20 dias.
 * Chamado pela página de login logo após um login que passou pelo 2FA, para que
 * os próximos acessos neste aparelho não peçam o código (step-up auth).
 */

import { NextResponse } from "next/server";
import { auth } from "@/auth";
import {
  signTrustToken,
  TRUST_COOKIE,
  TRUST_MAX_AGE,
} from "@backend/lib/2fa/trusted-device";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) {
    return NextResponse.json({ error: "não autenticado" }, { status: 401 });
  }

  const res = NextResponse.json({ ok: true });
  res.cookies.set(TRUST_COOKIE, signTrustToken(userId), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: TRUST_MAX_AGE,
  });
  return res;
}
