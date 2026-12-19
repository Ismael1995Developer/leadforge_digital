import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { safeNextPath } from "./safe-next";
import { LoginForm } from "./LoginForm";
import {
  SOCIAL_NOTICE_TEXT,
  socialNotice,
} from "@backend/lib/auth/social/cookies";

/**
 * Quem já tem sessão válida não vê o formulário de novo: o "Entrar" do site,
 * uma aba nova ou um favorito para /login levam direto ao painel.
 *
 * `auth()` daqui (e não a decodificação do middleware) porque é ela que
 * confere revogação e sessão vencida — a mesma régua do layout do painel.
 * Com réguas diferentes, um token revogado ficaria pingando entre /login e
 * /dashboard.
 */
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{
    produto?: string | string[];
    next?: string | string[];
    /** Feature-076.4: retorno do login social (lista fechada). */
    social?: string | string[];
    /** Erro do Auth.js num fluxo com redirect (`pages.error`). Nunca exibido. */
    error?: string | string[];
  }>;
}) {
  const session = await auth();
  if (session?.user && (session.user as { saasSignup?: boolean }).saasSignup) {
    redirect("/cadastro/painel");
  }
  const params = await searchParams;
  // `next` só aceita destinos internos de uma lista fechada (029.5).
  const next = safeNextPath(params?.next);
  if (session) redirect(next ?? "/dashboard");
  // `?produto=flow` só troca a marca da tela; a autenticação é a mesma.
  const produto = params?.produto;
  // O valor de `error` nunca aparece: qualquer um vira o aviso genérico.
  const notice =
    socialNotice(params?.social) ?? (params?.error ? "indisponivel" : null);
  return (
    <LoginForm
      produto={produto === "flow" ? "flow" : undefined}
      next={next}
      notice={notice ? SOCIAL_NOTICE_TEXT[notice] : null}
    />
  );
}
