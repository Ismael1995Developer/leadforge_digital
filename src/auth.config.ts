import type { NextAuthConfig } from "next-auth";
import { spaceForTicketsHost } from "@/lib/spaces/config";

export const authConfig: NextAuthConfig = {
  session: { strategy: "jwt" },
  pages: { signIn: "/login" },
  providers: [],
  callbacks: {
    authorized({ auth, request }) {
      // Host white-label de Tickets (ex.: chamados.myfamilybrasil.com.br):
      // NUNCA deixa o NextAuth redirecionar pra /login sozinho aqui — isso
      // exporia a existência do login administrativo no domínio público do
      // cliente. Sempre "autorizado" nesta camada; quem decide o que
      // realmente é servido (inclusive bloquear /dashboard com 404, mesmo
      // com sessão de admin válida) é o middleware (src/middleware.ts).
      const hostname = (request.headers.get("host") ?? "")
        .split(":")[0]
        .toLowerCase();
      if (spaceForTicketsHost(hostname)) return true;

      const isLoggedIn = !!auth?.user;
      const isPanel = request.nextUrl.pathname.startsWith("/dashboard");
      if (isPanel) return isLoggedIn;
      return true;
    },
    jwt({ token, user }) {
      if (user) {
        token.id = user.id;
        token.role = (user as { role?: string }).role;
        token.spaces = (user as { spaces?: string[] }).spaces ?? [];
        token.whatsappSpaces =
          (user as { whatsappSpaces?: string[] }).whatsappSpaces ?? [];
        token.tenantId = (user as { tenantId?: string }).tenantId;
      }
      return token;
    },
    session({ session, token }) {
      session.user.id = token.id as string;
      (session.user as { role?: string }).role = token.role as string;
      (session.user as { spaces?: string[] }).spaces =
        (token.spaces as string[]) ?? [];
      (session.user as { whatsappSpaces?: string[] }).whatsappSpaces =
        (token.whatsappSpaces as string[]) ?? [];
      (session.user as { tenantId?: string }).tenantId =
        token.tenantId as string;
      return session;
    },
  },
};
