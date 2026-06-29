import type { Metadata } from "next";
import HeaderHome from "@/components/layout/HeaderHome";
import { Footer } from "@/components/layout/Footer";
import { DiagnosticoClient } from "@/components/diagnostico/DiagnosticoClient";

export const metadata: Metadata = {
  title: "Diagnóstico digital gratuito — LeadForge Digital",
  description:
    "Descubra em segundos como está a presença digital do seu site: segurança (HTTPS), velocidade, SEO, adaptação ao celular e canais de contato. Análise gratuita e sem compromisso.",
  alternates: { canonical: "/diagnostico" },
  openGraph: {
    title: "Diagnóstico digital gratuito — LeadForge Digital",
    description:
      "Análise instantânea da presença digital do seu site: HTTPS, velocidade, SEO, mobile e contato.",
    url: "/diagnostico",
    type: "website",
  },
};

export default function DiagnosticoPage() {
  return (
    <>
      <HeaderHome />
      <main className="min-h-screen bg-gradient-to-b from-navy-50 to-white pt-24 dark:from-navy-950 dark:to-navy-900">
        <section className="container mx-auto px-4 pb-20 sm:px-6 lg:px-8">
          <div className="mx-auto mb-8 max-w-2xl text-center">
            <span className="inline-block rounded-full bg-orange-500/10 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-orange-500">
              Gratuito
            </span>
            <h1 className="mt-3 text-3xl font-extrabold tracking-tight text-navy-900 dark:text-white sm:text-4xl">
              Diagnóstico digital do seu site
            </h1>
            <p className="mt-3 text-base text-navy-800/70 dark:text-navy-100/60">
              Em segundos, veja como está a presença digital do seu negócio:
              segurança, velocidade, SEO, adaptação ao celular e canais de
              contato — com uma nota e o que melhorar.
            </p>
          </div>

          <DiagnosticoClient />
        </section>
      </main>
      <Footer />
    </>
  );
}
