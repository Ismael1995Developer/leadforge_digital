import type { Metadata } from "next";
import HeaderHome from "../../../components/layout/HeaderHome";
import { Footer } from "../../../components/layout/Footer";
import { WhatsAppFloat } from "@/components/shared/WhatsAppFloat";
import { ServiceSalesTemplate } from "../../../components/templates/ServiceSalesTemplate";
import { Contact } from "../../../components/sections/Contact";

export const metadata: Metadata = {
  title: "Sites em WordPress — LeadForge Digital",
  description:
    "Criação e manutenção de sites em WordPress: institucionais, blogs e lojas, com foco em SEO, velocidade e autonomia para o cliente.",
};

export default function WordPressPage() {
  return (
    <>
      <HeaderHome />
      <main>
        <ServiceSalesTemplate
          heroBadge="WordPress"
          title="Sites em WordPress que vendem"
          subtitle="Sites institucionais, blogs e lojas em WordPress — rápidos, otimizados para Google e fáceis de gerenciar no dia a dia."
          overview={
            <div className="space-y-4">
              <h2 className="text-2xl font-bold text-zinc-900 dark:text-white">
                Por que WordPress com a LeadForge
              </h2>
              <p className="text-zinc-600 dark:text-zinc-400 max-w-3xl">
                Unimos a flexibilidade do WordPress às boas práticas de
                performance e SEO da agência. Você ganha um site profissional,
                seguro e que você mesmo consegue atualizar — sem depender de
                código para cada pequena mudança.
              </p>
            </div>
          }
          modalities={
            <div className="grid gap-6 sm:grid-cols-3">
              {[
                {
                  t: "Site institucional",
                  d: "Presença profissional, páginas de serviços e captação de contatos.",
                },
                {
                  t: "Blog & conteúdo",
                  d: "Estrutura otimizada para SEO e publicação contínua de artigos.",
                },
                {
                  t: "Loja (WooCommerce)",
                  d: "Catálogo, carrinho e pagamentos integrados para vender online.",
                },
              ].map((m) => (
                <div
                  key={m.t}
                  className="rounded-xl border border-zinc-200 dark:border-zinc-800 p-6"
                >
                  <h3 className="font-semibold text-zinc-900 dark:text-white mb-2">
                    {m.t}
                  </h3>
                  <p className="text-sm text-zinc-600 dark:text-zinc-400">
                    {m.d}
                  </p>
                </div>
              ))}
            </div>
          }
          packages={
            <div className="rounded-xl bg-zinc-50 dark:bg-zinc-900/50 p-8 text-center">
              <h2 className="text-2xl font-bold text-zinc-900 dark:text-white mb-2">
                Projeto sob medida
              </h2>
              <p className="text-zinc-600 dark:text-zinc-400">
                Cada site é orçado conforme o escopo. Fale com a gente e receba
                uma proposta personalizada.
              </p>
            </div>
          }
        />
        <Contact />
      </main>
      <Footer />
      <WhatsAppFloat />
    </>
  );
}
