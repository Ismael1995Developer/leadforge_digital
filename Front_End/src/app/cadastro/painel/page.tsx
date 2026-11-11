import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { auth } from "@/auth";
import { publicSignupEnabled } from "@backend/lib/saas-signup/access";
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
    if (tenancy.kind === "tenant") redirect("/flow");
  }
  if (!publicSignupEnabled()) notFound();
  if (!session?.user?.id) redirect("/login");
  const home = await loadSignupHome(session.user.id);
  if (!home) notFound();
  return <CadastroPainel initial={home} email={session.user.email ?? ""} />;
}
