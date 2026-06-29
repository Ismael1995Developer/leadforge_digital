import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { authConfig } from "./auth.config";
import { prisma } from "@/lib/prisma";
import { rateLimit, resetRateLimit } from "@/lib/rate-limit";

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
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
