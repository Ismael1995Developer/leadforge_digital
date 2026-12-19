import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { auth } from "@/auth";
import { TRUST_COOKIE } from "@backend/lib/2fa/trusted-device";
import {
  SOCIAL_NEXT_COOKIE_BASE,
  socialCookieName,
} from "@backend/lib/auth/social/cookies";
import { socialTicketState } from "@backend/lib/auth/social/flow";
import { safeNextPath } from "../safe-next";
import { SocialTicketForm } from "./SocialTicketForm";

/**
 * Feature-076.4 — fim do login social. O callback do provedor gravou um ticket
 * de uso único neste navegador; aqui a pessoa confirma (e informa o código do
 * 2FA, se a regra pedir) e a sessão nasce pelo `social-ticket`.
 *
 * A página não consome o ticket e não diz por que um ticket não vale.
 */
export const dynamic = "force-dynamic";

export default async function SocialLoginPage() {
  const session = await auth();
  if (session) redirect("/dashboard");

  const jar = await cookies();
  const cookieHeader = jar
    .getAll()
    .map((c) => `${c.name}=${encodeURIComponent(c.value)}`)
    .join("; ");
  const state = await socialTicketState({
    cookieHeader,
    trustToken: jar.get(TRUST_COOKIE)?.value,
  });
  const next = safeNextPath(
    jar.get(socialCookieName(SOCIAL_NEXT_COOKIE_BASE))?.value,
  );

  return (
    <SocialTicketForm
      valid={state.status === "ready"}
      needsCode={state.status === "ready" && state.needsCode}
      next={next}
    />
  );
}
