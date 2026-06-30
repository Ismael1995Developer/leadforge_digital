import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { authConfig } from "./auth.config";
import { prisma } from "@/lib/prisma";
import { rateLimit, resetRateLimit } from "@/lib/rate-limit";
import {
  verifyTotp,
  decryptTotpSecret,
  matchBackupCode,
} from "@/lib/2fa/service";

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  // Código 2FA (TOTP ou de backup) — exigido só se o usuário ativou.
  token: z.string().trim().optional(),
});

export const { handlers, signIn, signOut, auth } = NextAuth({
  ...authConfig,
  providers: [
    Credentials({
      authorize: async (credentials) => {
        const parsed = loginSchema.safeParse(credentials);
        if (!parsed.success) return null;

        // Anti força-bruta: bloqueia após muitas tentativas (por e-mail).
        const key = `login:${parsed.data.email.toLowerCase()}`;
        if (!rateLimit(key, 8, 15 * 60 * 1000).ok) return null;

        const user = await prisma.user.findUnique({
          where: { email: parsed.data.email },
        });
        if (!user) return null;
        if (!user.active) return null; // acesso desligado

        const valid = await bcrypt.compare(parsed.data.password, user.password);
        if (!valid) return null;

        // 2FA: só exige se o usuário ativou (senão login segue como antes).
        if (user.twoFactorEnabled) {
          const code = (parsed.data.token ?? "").replace(/\s+/g, "");
          if (!code) return null;

          let ok = false;
          if (user.twoFactorSecret) {
            const secret = decryptTotpSecret(user.twoFactorSecret);
            if (secret) ok = verifyTotp(secret, code);
          }
          // Fallback: código de backup (uso único → consome ao usar).
          if (!ok && user.twoFactorBackupCodes.length) {
            const idx = await matchBackupCode(user.twoFactorBackupCodes, code);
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

        resetRateLimit(key); // sucesso → zera o contador
        return {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          spaces: user.spaces,
        };
      },
    }),
  ],
});
