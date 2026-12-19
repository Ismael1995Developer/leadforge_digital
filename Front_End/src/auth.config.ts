import type { NextAuthConfig } from "next-auth";
import {
  shortSessionExpired,
  shortSessionExpiry,
} from "@backend/lib/monitoramento/revocation";

/** Cookie de sessão explícito. `secure` só em HTTPS, para o login local continuar. */
export function sessionCookieOptions(
  url = process.env.AUTH_URL ?? process.env.NEXTAUTH_URL ?? "",
) {
  const secure = url.startsWith("https://");
  return {
    name: `${secure ? "__Secure-" : ""}authjs.session-token`,
    options: {
      httpOnly: true,
      sameSite: "lax" as const,
      path: "/",
      secure,
    },
  };
}

export const authConfig: NextAuthConfig = {
  session: { strategy: "jwt" },
  // Feature-076.4: erro do Auth.js num fluxo com redirect (login social:
  // `state` adulterado, cancelamento no provedor) volta ao /login com aviso
  // genérico, em vez da página de erro padrão do Auth.js.
  pages: { signIn: "/login", error: "/login" },
  cookies: { sessionToken: sessionCookieOptions() },
  providers: [],
  callbacks: {
    authorized({ auth, request }) {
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
        token.saasSignup =
          (user as { saasSignup?: boolean }).saasSignup === true;
        // Feature-049: maioridade a completar (conta anterior à regra).
        token.adultPending =
          (user as { adultPending?: boolean }).adultPending === true;
        // "Permanecer conectado" desmarcado → prazo fixo gravado no token.
        // Fica aqui, e não em `auth.ts`, para o middleware aplicar a mesma
        // régua. Sem a informação, vale a sessão longa (comportamento antigo).
        const expiresAt = shortSessionExpiry(
          (user as { stayConnected?: boolean }).stayConnected !== false,
          Date.now(),
        );
        if (expiresAt) token.sessionExpiresAt = expiresAt;
      }
      if (
        shortSessionExpired(
          token.sessionExpiresAt as number | undefined,
          Date.now(),
        )
      ) {
        return null;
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
      (session.user as { saasSignup?: boolean }).saasSignup =
        token.saasSignup === true;
      (session.user as { adultPending?: boolean }).adultPending =
        token.adultPending === true;
      return session;
    },
  },
};
