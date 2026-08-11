import type { NextAuthConfig } from "next-auth";

export const authConfig: NextAuthConfig = {
  session: { strategy: "jwt" },
  pages: { signIn: "/login" },
  providers: [],
  callbacks: {
    authorized({ auth, request: { nextUrl } }) {
      const isLoggedIn = !!auth?.user;
      const isPanel = nextUrl.pathname.startsWith("/dashboard");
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
