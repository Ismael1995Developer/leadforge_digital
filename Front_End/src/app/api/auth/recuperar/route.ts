import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@backend/lib/prisma";
import { createResetToken } from "@backend/lib/auth/reset";
import { sendEmail } from "@backend/lib/email";
import {
  authorizedEmailOrigin,
  trustedClientIp,
} from "@backend/lib/public-origin";
import { consumeSharedRateLimit } from "@backend/lib/rate-limit-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function resetEmailHtml(link: string): string {
  return `
  <div style="font-family: Arial, sans-serif; max-width: 520px; margin: 0 auto; color: #0F172A;">
    <div style="background: linear-gradient(135deg,#FF7A1A,#FFB347); color:#fff; padding:24px; border-radius:12px 12px 0 0;">
      <h1 style="margin:0; font-size:20px;">LeadForge OS — Redefinição de senha</h1>
    </div>
    <div style="background:#F4F7FB; padding:24px; border-radius:0 0 12px 12px;">
      <p>Recebemos um pedido para redefinir a senha do seu acesso.</p>
      <p>Clique no botão abaixo (válido por 1 hora):</p>
      <p style="text-align:center; margin:28px 0;">
        <a href="${link}" style="background:#FF7A1A; color:#fff; text-decoration:none; padding:12px 24px; border-radius:10px; font-weight:bold;">Redefinir senha</a>
      </p>
      <p style="font-size:12px; color:#64748B;">Se você não pediu isso, ignore este e-mail — sua senha continua a mesma.</p>
      <p style="font-size:12px; color:#64748B; word-break:break-all;">Link: ${link}</p>
    </div>
  </div>`;
}

/** POST /api/auth/recuperar — envia e-mail de redefinição (sem revelar se o e-mail existe). */
export async function POST(req: NextRequest) {
  const limit = await consumeSharedRateLimit(
    `reset:${trustedClientIp(req)}`,
    5,
    15 * 60 * 1000,
  );
  if (!limit.ok) {
    return NextResponse.json(
      { error: "Muitas tentativas. Tente novamente mais tarde." },
      { status: 429 },
    );
  }

  try {
    const body = await req.json();
    const email = String(body?.email ?? "")
      .trim()
      .toLowerCase();

    // Resposta genérica sempre (não revela se o e-mail existe).
    const generic = NextResponse.json({ ok: true });
    if (!email) return generic;

    // Limite por e-mail além do por IP: trocando de IP (proxy, VPN) dava pra
    // disparar quantos e-mails de redefinição quisesse para a mesma conta.
    // Conta antes de buscar o usuário e responde a genérica de sempre — o
    // limite não pode revelar se o e-mail existe.
    if (
      !(await consumeSharedRateLimit(`reset-email:${email}`, 3, 60 * 60 * 1000))
        .ok
    ) {
      return generic;
    }

    const user = await prisma.user.findUnique({ where: { email } });
    if (!user) return generic;

    const base = authorizedEmailOrigin();
    if (!base) return generic;
    const token = await createResetToken(user.id);
    const link = `${base}/redefinir-senha?token=${token}`;

    await sendEmail({
      to: user.email,
      subject: "Redefinição de senha — LeadForge OS",
      html: resetEmailHtml(link),
      // Central: auth.password_reset — From NO_REPLY; sem CC (token no corpo).
      senderProfile: "NO_REPLY",
    });

    return generic;
  } catch {
    // Ainda assim, resposta genérica.
    return NextResponse.json({ ok: true });
  }
}
