import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { LEGISPRO_ENTRY_PATH, safeNextPath } from "./safe-next";
import { LoginForm } from "./LoginForm";
import {
  SOCIAL_BIND_COOKIE_BASE,
  SOCIAL_NEXT_COOKIE_BASE,
  SOCIAL_NOTICE_LEGISPRO_TEXT,
  SOCIAL_NOTICE_TEXT,
  SOCIAL_SIGNUP_COOKIE_BASE,
  socialCookieName,
  socialNotice,
} from "@backend/lib/auth/social/cookies";
import { publicSocialProviders } from "@backend/lib/auth/social/providers";
import { readSocialSignupContext } from "@backend/lib/auth/social/signup-context";
import { TRIAL_HOME_PATH } from "@backend/lib/saas-signup/destination";
import { legisproPublicUrl } from "@backend/lib/saas-legispro-bridge/owner-entry";

/**
 * Feature-076.7: quem desistiu no Google a partir do teste grátis volta ao
 * teste, não à tela de login. Só com o contexto do cadastro assinado e preso
 * a este navegador (o mesmo que o `iniciar` gravou); o destino é fixo.
 */
async function cancelledTrialSignup(): Promise<boolean> {
  const jar = await cookies();
  return (
    readSocialSignupContext(
      jar.get(socialCookieName(SOCIAL_SIGNUP_COOKIE_BASE))?.value,
      jar.get(socialCookieName(SOCIAL_BIND_COOKIE_BASE))?.value,
    ) !== null
  );
}

/**
 * Feature-076.8: quem desistiu no Google a caminho do LegisPro (o login
 * social começou com o destino da ponte) volta à tela de login do LegisPro.
 * O destino é fixo; o cookie só decide se volta ou fica aqui.
 */
async function cancelledLegisproEntry(): Promise<string | null> {
  if (!(await legisproEntryInProgress())) return null;
  const base = legisproPublicUrl();
  return base ? `${base}/painel/login` : null;
}

/** O login social deste navegador começou com o destino da ponte do LegisPro? */
async function legisproEntryInProgress(): Promise<boolean> {
  const jar = await cookies();
  return (
    safeNextPath(jar.get(socialCookieName(SOCIAL_NEXT_COOKIE_BASE))?.value) ===
    LEGISPRO_ENTRY_PATH
  );
}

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
    /** Feature-076.8: provedor escolhido no login do LegisPro. */
    via?: string | string[];
  }>;
}) {
  const session = await auth();
  if (session?.user && (session.user as { saasSignup?: boolean }).saasSignup) {
    redirect("/cadastro/painel");
  }
  const params = await searchParams;
  // O valor de `error` nunca aparece: qualquer um vira o aviso genérico.
  // 076.7: `OAuthCallbackError` é o provedor voltando com erro em vez do
  // código; no Google, é quem desistiu na tela dele (`access_denied`). Volta
  // sem aviso, como se nada tivesse acontecido.
  const authError = Array.isArray(params?.error)
    ? params.error[0]
    : params?.error;
  // `next` só aceita destinos internos de uma lista fechada (029.5).
  // Bug-047: erro do Auth.js (que volta sem `next`) a caminho do LegisPro
  // mantém o destino da ponte, para o login com senha voltar para lá.
  const next =
    safeNextPath(params?.next) ??
    (authError &&
    authError !== "OAuthCallbackError" &&
    (await legisproEntryInProgress())
      ? LEGISPRO_ENTRY_PATH
      : null);
  if (session) redirect(next ?? "/dashboard");
  // `?produto=flow` só troca a marca da tela; a autenticação é a mesma.
  const produto = params?.produto;
  if (authError === "OAuthCallbackError") {
    if (await cancelledTrialSignup()) redirect(TRIAL_HOME_PATH);
    const legispro = await cancelledLegisproEntry();
    if (legispro) redirect(legispro);
  }
  const notice =
    socialNotice(params?.social) ??
    (authError && authError !== "OAuthCallbackError" ? "indisponivel" : null);
  // Feature-076.7: só os provedores ligados viram botão.
  const socialProviders = publicSocialProviders(process.env);
  // Feature-076.8: `via` só vale a caminho da ponte do LegisPro e só para um
  // provedor ligado; qualquer outro caso abre o login normal.
  const via = Array.isArray(params?.via) ? params.via[0] : params?.via;
  const autoStartProvider =
    next === LEGISPRO_ENTRY_PATH && !notice
      ? (socialProviders.find((p) => p.key === via)?.key ?? null)
      : null;
  return (
    <LoginForm
      produto={produto === "flow" ? "flow" : undefined}
      next={next}
      notice={
        notice
          ? // Bug-047: a caminho do LegisPro, o aviso diz como seguir.
            (next === LEGISPRO_ENTRY_PATH
              ? SOCIAL_NOTICE_LEGISPRO_TEXT
              : SOCIAL_NOTICE_TEXT)[notice]
          : null
      }
      socialProviders={socialProviders}
      autoStartProvider={autoStartProvider}
    />
  );
}
