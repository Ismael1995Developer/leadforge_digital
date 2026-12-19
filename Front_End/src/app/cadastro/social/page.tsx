import Link from "next/link";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";

import { auth } from "@/auth";
import { socialSignupState } from "@backend/lib/auth/social/signup";
import { publicSignupEnabled } from "@backend/lib/saas-signup/access";

import { SocialSignupForm } from "./SocialSignupForm";

/**
 * Feature-076.5 — fim do cadastro com Google ou Microsoft. O callback do
 * provedor gravou um ticket de CADASTRO neste navegador, com o contexto
 * original (hoje: teste grátis do LegisPro, Feature-074). Aqui a pessoa aceita
 * os termos e declara a maioridade; sem senha. A página não consome o ticket
 * e não diz por que um ticket não vale.
 */
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Concluir cadastro",
  robots: { index: false, follow: false },
};

export default async function SocialSignupPage() {
  if (!publicSignupEnabled()) notFound();
  const session = await auth();
  if (session?.user?.id) redirect("/cadastro/painel");

  const jar = await cookies();
  const cookieHeader = jar
    .getAll()
    .map((c) => `${c.name}=${encodeURIComponent(c.value)}`)
    .join("; ");
  const state = await socialSignupState({ cookieHeader });

  return (
    <main className="min-h-screen bg-zinc-50">
      <div className="mx-auto max-w-xl px-4 py-8 sm:py-12">
        <header className="mb-6">
          <p className="text-xs font-semibold uppercase tracking-wide text-navy-600">
            LegisPro
          </p>
          <h1 className="text-2xl font-semibold text-zinc-900">
            Testar grátis
          </h1>
          <p className="mt-1 text-sm text-zinc-600">
            Sem cartão, sem plano e sem cobrança.
          </p>
        </header>
        {state.status === "ready" ? (
          <SocialSignupForm
            provider={state.provider}
            providerEmail={state.providerEmail}
            emailProven={state.emailProven}
            name={state.name}
            codeEmail={state.codeEmail}
          />
        ) : (
          <div
            role="status"
            className="space-y-3 rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900"
          >
            <p>
              O tempo para concluir o cadastro acabou ou ele foi aberto em outro
              navegador. Comece de novo.
            </p>
            <Link
              href="/checkout?intencao=teste"
              className="inline-flex min-h-11 items-center font-medium underline"
            >
              Voltar ao teste grátis
            </Link>
          </div>
        )}
      </div>
    </main>
  );
}
