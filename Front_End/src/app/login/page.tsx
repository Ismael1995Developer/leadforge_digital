import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { LoginForm } from "./LoginForm";

/**
 * Quem já tem sessão válida não vê o formulário de novo: o "Entrar" do site,
 * uma aba nova ou um favorito para /login levam direto ao painel.
 *
 * `auth()` daqui (e não a decodificação do middleware) porque é ela que
 * confere revogação e sessão vencida — a mesma régua do layout do painel.
 * Com réguas diferentes, um token revogado ficaria pingando entre /login e
 * /dashboard.
 */
export default async function LoginPage() {
  const session = await auth();
  if (session?.user && (session.user as { saasSignup?: boolean }).saasSignup) {
    redirect("/cadastro/painel");
  }
  if (session) redirect("/dashboard");
  return <LoginForm />;
}
