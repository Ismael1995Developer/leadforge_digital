import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, MessageCircle } from "lucide-react";
import HeaderHome from "../../components/layout/HeaderHome";
import { Footer } from "../../components/layout/Footer";
import { WhatsAppFloat } from "@/components/shared/WhatsAppFloat";
import { Breadcrumbs } from "@/components/shared/Breadcrumbs";
import { MetaContactLink } from "@/components/shared/MetaContactLink";
import { Container } from "../../components/ui/Container";
import { Section } from "../../components/ui/Section";
import { Contact } from "../../components/sections/Contact";
import { EMPRESA, absoluteUrl } from "@/lib/site";

const PAGE_PATH = "/servicos";

export const metadata: Metadata = {
  // Palavra-chave principal: "serviços de marketing digital".
  // Secundárias: agência de marketing digital, automação comercial,
  // criação de sites, tráfego pago, CRM, IA para empresas.
  title: "Serviços de Marketing Digital, Sites e Automação em Caxias do Sul",
  description:
    "Conheça os serviços da LeadForge Digital em Caxias do Sul: tráfego pago, criação de sites, WordPress, CRM com IA no WhatsApp e automação de processos para pequenas empresas da Serra Gaúcha.",
  keywords: [
    "serviços de marketing digital",
    "agência de marketing digital",
    "automação comercial",
    "criação de sites",
    "tráfego pago",
    "CRM para pequenas empresas",
    "IA para empresas",
  ],
  alternates: { canonical: PAGE_PATH },
  openGraph: {
    type: "website",
    locale: "pt_BR",
    siteName: EMPRESA.nome,
    url: PAGE_PATH,
    title:
      "Serviços de Marketing Digital, Sites e Automação em Caxias do Sul | LeadForge Digital",
    description:
      "Tráfego pago, criação de sites, WordPress, CRM com IA no WhatsApp e automação de processos para pequenas empresas de Caxias do Sul.",
    images: ["/og-image.jpg"],
  },
  twitter: {
    title:
      "Serviços de Marketing Digital, Sites e Automação em Caxias do Sul | LeadForge Digital",
  },
};

/**
 * Serviços com página própria. Cada entrada é um destino real — nada aqui
 * aponta para página inexistente ou criada só para posicionar palavra-chave.
 */
const SERVICOS = [
  {
    nome: "Gestão de tráfego pago",
    path: "/servicos/gestor-trafego",
    resumo:
      "Campanhas de Google Ads e Meta Ads criadas, monitoradas e otimizadas para gerar leads qualificados.",
    paraQuem: "Para quem precisa de uma fonte previsível de contatos.",
  },
  {
    nome: "Criação de sites e landing pages",
    path: "/servicos/desenvolvimento-moderno",
    resumo:
      "Sites institucionais e landing pages em Next.js e React, com foco em velocidade, SEO técnico e conversão.",
    paraQuem: "Para quem não tem site ou tem um site lento e desatualizado.",
  },
  {
    nome: "Sites em WordPress",
    path: "/servicos/wordpress",
    resumo:
      "Sites institucionais, blogs e lojas em WordPress, otimizados para o Google e fáceis de atualizar sem depender de código.",
    paraQuem: "Para quem quer autonomia para publicar conteúdo.",
  },
  {
    nome: "LeadForge Flow: CRM com IA no WhatsApp",
    path: "/crm-whatsapp-ia",
    resumo:
      "Produto próprio da LeadForge Digital: WhatsApp, inteligência artificial e CRM em uma só plataforma. A IA atende e qualifica os leads e o funil se organiza sozinho.",
    paraQuem: "Para quem perde venda por demorar a responder no WhatsApp.",
  },
  {
    nome: "Diagnóstico automático do site",
    path: "/diagnostico",
    resumo:
      "Ferramenta gratuita que analisa o seu site na hora: segurança, velocidade, SEO, adaptação ao celular e canais de contato, com nota de 0 a 100. Não substitui a conversa com a equipe.",
    paraQuem: "Para quem quer saber o que melhorar antes de contratar algo.",
  },
] as const;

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
              Serviços de marketing digital, sites e automação
            </h1>

            <p className="max-w-3xl text-lg leading-relaxed text-navy-100/85">
              A LeadForge Digital atende pequenas empresas de{" "}
              {EMPRESA.endereco.cidade} e da Serra Gaúcha em três frentes que se
              conectam: <strong className="text-white">atrair</strong> (tráfego
              pago e SEO), <strong className="text-white">converter</strong>{" "}
              (sites e landing pages) e{" "}
              <strong className="text-white">atender</strong> (CRM, WhatsApp com
              IA e automação), com atendimento presencial e remoto. Escolha por
              onde começar.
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
