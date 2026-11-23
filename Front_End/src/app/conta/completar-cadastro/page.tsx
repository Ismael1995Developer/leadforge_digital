import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { auth } from "@/auth";
import { safeAdultNext } from "@backend/lib/auth/adult-gate";
import { loadAdultDeclarationPending } from "@backend/lib/auth/adult-declaration";

import { CompletarCadastroForm } from "./CompletarCadastroForm";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Complete seu cadastro — LeadForge",
  robots: { index: false, follow: false },
};

/**
 * Feature-049.4 (ECA Digital): conta anterior à regra informa a data de
 * nascimento e declara maioridade antes de usar o painel. Exige sessão; o
 * `next` só aceita caminho interno.
 */
export default async function CompletarCadastroPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const { next } = await searchParams;
  const returnTo = safeAdultNext(Array.isArray(next) ? next[0] : next);
  const session = await auth();
  if (!session?.user?.id) {
    redirect(`/login?next=${encodeURIComponent("/conta/completar-cadastro")}`);
  }
  const pending = await loadAdultDeclarationPending(session.user.id);
  if (pending === null) notFound();
  if (!pending) redirect(returnTo);
  return (
    <main className="mx-auto max-w-xl space-y-4 px-4 py-10">
      <h1 className="text-2xl font-semibold">Complete seu cadastro</h1>
      <p className="text-sm text-muted-foreground">
        Para continuar usando o sistema, informe sua data de nascimento e
        confirme a declaração abaixo. O uso é permitido apenas para pessoas com
        18 anos ou mais.
      </p>
      <CompletarCadastroForm returnTo={returnTo} />
    </main>
  );
}
