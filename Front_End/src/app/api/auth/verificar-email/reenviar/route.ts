import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@backend/lib/prisma";
import { createEmailVerificationToken } from "@backend/lib/auth/email-verification";
import { sendEmail } from "@backend/lib/email/sender";
import { rateLimit } from "@backend/lib/rate-limit";
import { getClientIp } from "@backend/lib/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function verificationEmailHtml(link: string): string {
  return `<p>Confirme seu e-mail no LeadForge OS. O link vale por 24 horas.</p><p><a href="${link}">Confirmar e-mail</a></p>`;
}

/** POST /api/auth/verificar-email/reenviar — resposta genérica. */
export async function POST(req: NextRequest) {
  const generic = NextResponse.json({ ok: true });
  if (!rateLimit(`verify-email-ip:${getClientIp(req)}`, 5, 15 * 60 * 1000).ok) {
    return NextResponse.json(
      { error: "Muitas tentativas. Tente novamente mais tarde." },
      { status: 429 },
    );
  }

  try {
    const body = await req.json().catch(() => ({}));
    const email = String(body?.email ?? "")
      .trim()
      .toLowerCase();
    if (!email) return generic;
    if (!rateLimit(`verify-email:${email}`, 3, 60 * 60 * 1000).ok) {
      return generic;
    }

    const user = await prisma.user.findUnique({
      where: { email },
      select: { id: true, email: true, emailVerifiedAt: true },
    });
    if (!user || user.emailVerifiedAt) return generic;

    const token = await createEmailVerificationToken(user.id);
    const base = (
      process.env.NEXT_PUBLIC_BASE_URL ||
      new URL(req.url).origin ||
      ""
    ).replace(/\/+$/, "");
    const link = `${base}/verificar-email?token=${token}`;
    await sendEmail({
      to: user.email,
      subject: "Confirme seu e-mail — LeadForge OS",
      html: verificationEmailHtml(link),
      senderProfile: "NO_REPLY",
    });
    return generic;
  } catch {
    return generic;
  }
}
