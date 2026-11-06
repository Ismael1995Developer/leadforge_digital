import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { auth } from "@/auth";
import { publicSignupEnabled } from "@backend/lib/saas-signup/access";
import { loadSignupHome } from "@backend/lib/saas-signup/provision";

import { CadastroPainel } from "./CadastroPainel";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Sua conta",
  robots: { index: false, follow: false },
};

export default async function CadastroPainelPage() {
  if (!publicSignupEnabled()) notFound();
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const home = await loadSignupHome(session.user.id);
  if (!home) notFound();
  return <CadastroPainel initial={home} email={session.user.email ?? ""} />;
}
