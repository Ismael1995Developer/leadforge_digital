import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, MessageCircle } from "lucide-react";
import HeaderHome from "@website/components/layout/HeaderHome";
import { Footer } from "@website/components/layout/Footer";
import { WhatsAppFloat } from "@website/components/shared/WhatsAppFloat";
import { Breadcrumbs } from "@website/components/shared/Breadcrumbs";
import { MetaContactLink } from "@website/components/shared/MetaContactLink";
import { Container } from "@frontend/components/ui/Container";
import { Section } from "@frontend/components/ui/Section";
import { Contact } from "@website/components/sections/Contact";
import {
  EMPRESA,
  SERVICOS_COM_PAGINA,
  absoluteUrl,
  tituloDaPagina,
} from "@backend/lib/site";

const PAGE_PATH = "/servicos";

export const metadata: Metadata = {
  // Página-índice: nomeia os serviços que lista. "Marketing digital, sites e
  // automação em Caxias do Sul" é o termo da HOME — repetido aqui, as duas
  // disputavam a mesma busca. Cada serviço tem a própria página e termo.
  title: tituloDaPagina(
    "Serviços: Tráfego Pago, Sites, WordPress e CRM com IA",
  ),
  description:
    "Compare os serviços da LeadForge Digital — gestão de tráfego pago, criação de sites e landing pages, sites em WordPress e CRM com IA no WhatsApp — e veja qual resolve o gargalo da sua empresa.",
  keywords: [
    "serviços de tráfego pago",
    "criação de sites e landing pages",
    "sites em WordPress",
    "CRM com IA no WhatsApp",
    "automação comercial",
    "CRM para pequenas empresas",
  ],
  alternates: { canonical: PAGE_PATH },
  openGraph: {
    type: "website",
    locale: "pt_BR",
    siteName: EMPRESA.nome,
    url: PAGE_PATH,
    title:
      "Serviços: Tráfego Pago, Sites, WordPress e CRM com IA | LeadForge Digital",
    description:
      "Gestão de tráfego pago, criação de sites e landing pages, sites em WordPress e CRM com IA no WhatsApp para pequenas empresas.",
    images: ["/og-image.jpg"],
  },
  twitter: {
    title:
      "Serviços: Tráfego Pago, Sites, WordPress e CRM com IA | LeadForge Digital",
  },
};

/** Serviços com página própria — mesma lista das páginas regionais. */
const SERVICOS = SERVICOS_COM_PAGINA;

export default function ServicosPage() {
  // ItemList: descreve para os buscadores que esta é a página-índice que
  // organiza os serviços, e qual a ordem deles.
  const listaSchema = {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: "Serviços da LeadForge Digital",
    itemListElement: SERVICOS.map((servico, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: servico.nome,
      url: absoluteUrl(servico.path),
    })),
  };

  const whatsappUrl = `https://wa.me/${EMPRESA.whatsapp}?text=${encodeURIComponent(
    "Olá! Vim pela página de Serviços do site e quero conversar sobre um projeto.",
  )}`;

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(listaSchema) }}
      />
      <HeaderHome />
      <main>
        <Section background="navy" className="pt-28">
          <Container className="space-y-5">
            <Breadcrumbs
              className="text-navy-100/80"
              trilha={[
                { nome: "Início", path: "/" },
                { nome: "Serviços", path: PAGE_PATH },
              ]}
            />

            <h1 className="max-w-4xl text-3xl font-extrabold leading-tight text-white sm:text-4xl lg:text-5xl">
              Tráfego pago, criação de sites, WordPress e CRM com IA
            </h1>

            <p className="max-w-3xl text-lg leading-relaxed text-navy-100/85">
              A LeadForge Digital atende pequenas empresas de{" "}
              {EMPRESA.endereco.cidade} e da Serra Gaúcha em três frentes que se
              conectam: <strong className="text-white">atrair</strong> (tráfego
              pago e SEO), <strong className="text-white">converter</strong>{" "}
              (sites e landing pages) e{" "}
              <strong className="text-white">atender</strong> (CRM, WhatsApp com
              IA e automação). Escolha por onde começar.
            </p>

            <div className="pt-2">
              <MetaContactLink
                source="servicos_hero"
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-7 py-3.5 font-semibold text-white shadow-lg transition-transform hover:scale-[1.03]"
              >
                <MessageCircle className="h-5 w-5" aria-hidden="true" />
                Falar com a equipe no WhatsApp
              </MetaContactLink>
            </div>
          </Container>
        </Section>

        <Section>
          <Container>
            <h2 className="mb-8 text-2xl font-bold text-zinc-900 dark:text-white">
              O que a LeadForge faz
            </h2>
            <ul className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
              {SERVICOS.map((servico) => (
                <li key={servico.path}>
                  <Link
                    href={servico.path}
                    className="flex h-full flex-col rounded-xl border border-zinc-200 p-6 transition-colors hover:border-navy-400 dark:border-zinc-800 dark:hover:border-cyan-500"
                  >
                    <h3 className="mb-2 text-lg font-semibold text-zinc-900 dark:text-white">
                      {servico.nome}
                    </h3>
                    <p className="mb-3 flex-1 text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
                      {servico.resumo}
                    </p>
                    <p className="mb-4 text-sm italic text-zinc-500 dark:text-zinc-500">
                      {servico.paraQuem}
                    </p>
                    <span className="inline-flex items-center gap-1 text-sm font-semibold text-navy-600 dark:text-cyan-400">
                      Ver detalhes: {servico.nome}
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </Container>
        </Section>

        <Contact />
      </main>
      <Footer />
      <WhatsAppFloat />
    </>
  );
}
