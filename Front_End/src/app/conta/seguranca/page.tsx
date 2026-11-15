import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { auth } from "@/auth";
import {
  loadTwoFactorState,
  safeReturnPath,
} from "@backend/lib/saas-signup/return-path";

import { SegurancaContratacao } from "./SegurancaContratacao";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Verificação em duas etapas — LeadForge",
  robots: { index: false, follow: false },
};

/**
 * Ativação do 2FA para contratar (Feature-033.A5). Exige sessão; o `next` só
 * vale para `/conta/plano` (lista fechada), nunca redireciona para fora.
 */
export default async function ContaSegurancaPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const { next } = await searchParams;
  const returnTo = safeReturnPath(Array.isArray(next) ? next[0] : next);
  const session = await auth();
  if (!session?.user?.id) {
    redirect(
      `/login?next=${encodeURIComponent(
        `/conta/seguranca${returnTo ? `?next=${encodeURIComponent(returnTo)}` : ""}`,
      )}`,
    );
  }
  const state = await loadTwoFactorState(session.user.id);
  if (!state) notFound();
  return (
    <main className="mx-auto max-w-2xl space-y-4 px-4 py-10">
      <h1 className="text-2xl font-semibold">Verificação em duas etapas</h1>
      <p className="text-sm text-muted-foreground">
        Ela é exigida para contratar um plano. Depois de ativar, você volta ao
        checkout.
      </p>
      <SegurancaContratacao
        email={state.email}
        enabled={state.enabled}
        backupCount={state.backupCount}
        returnTo={returnTo}
      />
    </main>
  );
}
