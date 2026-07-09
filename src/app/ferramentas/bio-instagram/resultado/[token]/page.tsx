import type { Metadata } from "next";
import Link from "next/link";
import { Lock, Sparkles } from "lucide-react";
import HeaderHome from "@/components/layout/HeaderHome";
import { Footer } from "@/components/layout/Footer";
import { getGenerationView } from "@/lib/bio-instagram/repository";
import { BioVariantCard } from "@/components/ferramentas/BioVariantCard";

export const metadata: Metadata = {
  title: "Sua bio para Instagram — LeadForge Digital",
  robots: { index: false, follow: false },
};

export default async function BioResultadoPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const view = await getGenerationView(token).catch(() => null);

  return (
    <>
      <HeaderHome />
      <main className="min-h-screen bg-gradient-to-b from-navy-50 to-white pt-24">
        <section className="container mx-auto max-w-3xl px-4 pb-20 sm:px-6 lg:px-8">
          {!view ? (
            <div className="rounded-2xl border border-navy-200 bg-white p-8 text-center">
              <h1 className="text-xl font-bold text-navy-900">
                Não encontramos essa geração
              </h1>
              <p className="mt-2 text-sm text-navy-800/70">
                O link pode estar incorreto ou ter expirado.
              </p>
              <Link
                href="/#gerador-de-bio"
                className="mt-5 inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-5 py-2.5 text-sm font-semibold text-white shadow-lg"
              >
                Gerar minha bio
              </Link>
            </div>
          ) : view.status !== "unlocked" || !view.bios ? (
            <div className="rounded-2xl border border-navy-200 bg-white p-8 text-center">
              <Lock className="mx-auto h-8 w-8 text-navy-800/40" />
              <h1 className="mt-3 text-xl font-bold text-navy-900">
                Ainda não desbloqueado
              </h1>
              <p className="mt-2 text-sm text-navy-800/70">
                Volte à home para concluir o pagamento e liberar suas 5 versões
                completas.
              </p>
              <Link
                href="/#gerador-de-bio"
                className="mt-5 inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-5 py-2.5 text-sm font-semibold text-white shadow-lg"
              >
                Voltar ao gerador
              </Link>
            </div>
          ) : (
            <>
              <div className="mb-8 text-center">
                <span className="inline-flex items-center gap-2 rounded-full border border-orange-400/30 bg-orange-400/10 px-4 py-2 text-sm font-semibold text-orange-600">
                  <Sparkles className="h-4 w-4" />
                  Pagamento aprovado
                </span>
                <h1 className="mt-4 text-2xl font-extrabold text-navy-900 sm:text-3xl">
                  Suas 5 bios estão prontas
                </h1>
              </div>

              <div className="space-y-4">
                {view.bios.variants.map((v) => (
                  <BioVariantCard key={v.label} variant={v} />
                ))}
              </div>

              <div className="mt-6 rounded-xl border border-navy-200 bg-white p-5">
                <p className="text-xs font-semibold uppercase tracking-wider text-orange-500">
                  Sugestões de emojis
                </p>
                <p className="mt-2 text-lg">
                  {view.bios.emojiSuggestions.join("  ")}
                </p>
              </div>

              {view.bios.ctaSuggestion && (
                <div className="mt-4 rounded-xl border border-navy-200 bg-white p-5">
                  <p className="text-xs font-semibold uppercase tracking-wider text-orange-500">
                    Frase de CTA
                  </p>
                  <p className="mt-2 text-sm text-navy-900">
                    {view.bios.ctaSuggestion}
                  </p>
                </div>
              )}

              <div className="mt-8 text-center">
                <Link
                  href="/#gerador-de-bio"
                  className="text-sm font-medium text-navy-800/60 hover:text-navy-900"
                >
                  Gerar outra bio
                </Link>
              </div>
            </>
          )}
        </section>
      </main>
      <Footer />
    </>
  );
}
