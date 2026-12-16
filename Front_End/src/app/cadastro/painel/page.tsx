import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { auth } from "@/auth";
import { publicSignupEnabled } from "@backend/lib/saas-signup/access";
import { cookies } from "next/headers";

import {
  SIGNUP_PLAN_COOKIE,
  signupDestination,
  TRIAL_HOME_PATH,
} from "@backend/lib/saas-signup/destination";
import { loadSignupHome } from "@backend/lib/saas-signup/provision";
import { resolveActorTenancy } from "@backend/lib/tenant/actor-tenancy";

import { CadastroPainel } from "./CadastroPainel";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Sua conta",
  robots: { index: false, follow: false },
};

export default async function CadastroPainelPage() {
  const session = await auth();
  // Feature-017.6: quem já tem organização provisionada mora em /flow. Vale
  // mesmo com o cadastro público desligado (a conta já existe).
  if (session?.user?.id) {
    const tenancy = await resolveActorTenancy({
      id: session.user.id,
      via: "session",
    });
    if (tenancy.kind === "tenant") {
      // Feature-032.3: o Legispro continua na contratação; o Flow, em /flow.
      const draftHome = await loadSignupHome(session.user.id);
      redirect(
        signupDestination(
          draftHome?.productKey ?? "leadforge_flow",
          (await cookies()).get(SIGNUP_PLAN_COOKIE)?.value,
          draftHome?.intent,
        ),
      );
    }
  }
  if (!publicSignupEnabled()) notFound();
  if (!session?.user?.id) redirect("/login");
  const home = await loadSignupHome(session.user.id);
  if (!home) notFound();
  // Feature-074.3: teste do LegisPro retomado (ex.: e-mail confirmado pelo
  // link em outro aparelho) continua no teste, sem 2FA nem contratação.
  if (home.intent === "trial" && home.productKey === "erp_juridico") {
    redirect(TRIAL_HOME_PATH);
  }
  return <CadastroPainel initial={home} email={session.user.email ?? ""} />;
}
