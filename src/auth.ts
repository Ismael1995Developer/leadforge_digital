import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { authConfig } from "./auth.config";
import { prisma } from "@/lib/prisma";
import { rateLimit, resetRateLimit, peekRateLimit } from "@/lib/rate-limit";
import {
  verifyTotp,
  decryptTotpSecret,
  matchBackupCode,
} from "@/lib/2fa/service";
import { verifyTrustToken, TRUST_COOKIE } from "@/lib/2fa/trusted-device";
import { verifyTurnstile } from "@/lib/turnstile";

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  // Código 2FA (TOTP ou de backup) — exigido só se o usuário ativou.
  token: z.string().trim().optional(),
  // Token do Cloudflare Turnstile (anti-bot) — validado se estiver habilitado.
  turnstileToken: z.string().optional(),
});

/** Lê um cookie do header da requisição (para o selo de dispositivo confiável). */
function readCookie(
  request: Request | undefined,
  name: string,
): string | undefined {
  const header = request?.headers?.get("cookie");
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) {
      return decodeURIComponent(part.slice(eq + 1).trim());
    }
  }
  return undefined;
}

export const { handlers, signIn, signOut, auth } = NextAuth({
  ...authConfig,
  providers: [
    Credentials({
      authorize: async (credentials, request) => {
        const parsed = loginSchema.safeParse(credentials);
        if (!parsed.success) return null;

        // Anti força-bruta: bloqueia após muitas tentativas (por e-mail).
        const key = `login:${parsed.data.email.toLowerCase()}`;
        if (!rateLimit(key, 8, 15 * 60 * 1000).ok) return null;

        // Anti-bot (Cloudflare Turnstile) — no-op se não configurado no .env.
        const ip =
          request?.headers.get("cf-connecting-ip") ||
          request?.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
          undefined;
        if (!(await verifyTurnstile(parsed.data.turnstileToken, ip))) {
          return null;
        }

        const user = await prisma.user.findUnique({
          where: { email: parsed.data.email },
          include: {
            tenantMemberships: {
              where: { active: true, tenant: { active: true } },
              orderBy: { createdAt: "asc" },
              take: 1,
              select: { tenantId: true },
            },
          },
        });
        if (!user) return null;
        if (!user.active) return null; // acesso desligado

        const valid = await bcrypt.compare(parsed.data.password, user.password);
        if (!valid) return null;

        // 2FA (step-up): só exige o código se o usuário ativou E o dispositivo
        // NÃO é confiável, OU há sinal de risco (≥3 tentativas recentes para
        // este e-mail). Dispositivo confiável + sem risco → pula o 2FA.
        if (user.twoFactorEnabled) {
          const trustToken = readCookie(request, TRUST_COOKIE);
          const trusted = trustToken
            ? verifyTrustToken(trustToken, user.id)
            : false;
          const risky = peekRateLimit(key) >= 3;

          if (!trusted || risky) {
            const code = (parsed.data.token ?? "").replace(/\s+/g, "");
            if (!code) return null;

            let ok = false;
            if (user.twoFactorSecret) {
              const secret = decryptTotpSecret(user.twoFactorSecret);
              if (secret) ok = verifyTotp(secret, code);
            }
            // Fallback: código de backup (uso único → consome ao usar).
            if (!ok && user.twoFactorBackupCodes.length) {
              const idx = await matchBackupCode(
                user.twoFactorBackupCodes,
                code,
              );
              if (idx >= 0) {
                ok = true;
                const remaining = user.twoFactorBackupCodes.filter(
                  (_, i) => i !== idx,
                );
                await prisma.user.update({
                  where: { id: user.id },
                  data: { twoFactorBackupCodes: remaining },
                });
              }
            }
            if (!ok) return null;
          }
        }

        resetRateLimit(key); // sucesso → zera o contador
        await prisma.user.update({
          where: { id: user.id },
          data: { lastLoginAt: new Date() },
        });
        return {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          spaces: user.spaces,
          whatsappSpaces: user.whatsappSpaces,
          tenantId:
            user.tenantMemberships[0]?.tenantId ??
            process.env.DEFAULT_TENANT_ID?.trim() ??
            "leadforge",
        };
      },
    }),
  ],
});
