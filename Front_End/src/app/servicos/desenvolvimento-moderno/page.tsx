import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, MessageCircle } from "lucide-react";
import HeaderHome from "@website/components/layout/HeaderHome";
import { Footer } from "@website/components/layout/Footer";
import { WhatsAppFloat } from "@website/components/shared/WhatsAppFloat";
import { Breadcrumbs } from "@website/components/shared/Breadcrumbs";
import { MetaContactLink } from "@website/components/shared/MetaContactLink";
import { FaqSection } from "@website/components/shared/FaqSection";
import { Container } from "@frontend/components/ui/Container";
import { Section } from "@frontend/components/ui/Section";
import { DesenvolvimentoSection } from "@website/components/sections/DesenvolvimentoSection";
import { BeyondWebsiteSection } from "@website/components/sections/BeyondWebsiteSection";
import { Contact } from "@website/components/sections/Contact";
import {
  EMPRESA,
  servicoSchema,
  tituloDaPagina,
  type PerguntaFrequente,
} from "@backend/lib/site";
import { ServicoLocalLinks } from "@website/components/shared/ServicoLocalLinks";

const PAGE_PATH = "/servicos/desenvolvimento-moderno";

export const metadata: Metadata = {
  // Palavra-chave principal: "criação de sites profissionais".
  // Secundárias: desenvolvimento de sites, criação de landing pages,
  // sites em Next.js, SEO para empresas, performance web.
  title: tituloDaPagina(
    "Criação de Sites Profissionais e Landing Pages em Caxias do Sul",
  ),
  description:
    "Criação de sites profissionais e landing pages em Caxias do Sul com Next.js e React: carregamento rápido, estrutura preparada para SEO e foco em converter visita em contato. Peça um orçamento.",
  keywords: [
    "criação de sites profissionais",
    "desenvolvimento de sites",
    "criação de landing pages",
    "site em Next.js",
    "SEO para empresas",
    "performance web",
    "criação de sites Caxias do Sul",
  ],
  alternates: { canonical: PAGE_PATH },
  openGraph: {
    type: "website",
    locale: "pt_BR",
    siteName: EMPRESA.nome,
    url: PAGE_PATH,
    title:
      "Criação de Sites Profissionais e Landing Pages em Caxias do Sul | LeadForge Digital",
    description:
      "Sites, landing pages e aplicações rápidas e otimizadas com Next.js e React, focadas em performance, SEO e conversão.",
    images: ["/og-image.jpg"],
  },
  twitter: {
    title:
      "Criação de Sites Profissionais e Landing Pages em Caxias do Sul | LeadForge Digital",
  },
};

/** Entregas do serviço — base do OfferCatalog no JSON-LD. */
const INCLUI = [
  "Site institucional ou landing page sob medida",
  "Layout responsivo para celular, tablet e desktop",
  "Estrutura técnica preparada para SEO (metadados, headings e dados estruturados)",
  "Otimização de carregamento e Core Web Vitals",
  "Formulários de contato e botões de WhatsApp integrados",
] as const;

const PERGUNTAS: readonly PerguntaFrequente[] = [
  {
    pergunta: "Quanto tempo leva para criar um site profissional?",
    resposta:
      "O prazo depende do escopo: uma landing page de página única é bem mais rápida que um site institucional com várias páginas de serviço. O que define o cronograma é principalmente a definição do conteúdo (textos, fotos e informações do negócio). Fale com a gente pelo WhatsApp descrevendo o que precisa para receber um prazo real para o seu caso.",
  },
  {
    pergunta: "Qual a diferença entre um site e uma landing page?",
    resposta:
      "Um site institucional apresenta o negócio como um todo, com páginas separadas para serviços, portfólio e contato. Uma landing page é uma página única com um objetivo específico — normalmente receber o tráfego de uma campanha de anúncios e converter o visitante em contato. Muitas empresas usam os dois: o site como base e landing pages para cada campanha.",
  },
  {
    pergunta: "Por que usar Next.js e React em vez de um construtor de sites?",
    resposta:
      "Construtores visuais entregam rápido, mas costumam gerar páginas pesadas, o que prejudica o carregamento e o posicionamento no Google. Com Next.js e React o conteúdo é renderizado no servidor e chega pronto para o rastreador, com controle fino sobre performance, metadados e dados estruturados. É a escolha indicada quando o site precisa competir por buscas.",
  },
  {
    pergunta: "O site já vem otimizado para o Google?",
    resposta:
      "Sim, na parte técnica: títulos e descrições por página, headings organizados, URLs legíveis, sitemap, canonical, dados estruturados e otimização de carregamento. Isso é a base do SEO. Aparecer nas primeiras posições também depende de conteúdo e de tempo — não é um resultado que se garanta na entrega do site.",
  },
  {
    pergunta: "Vocês também cuidam do site depois de pronto?",
    resposta:
      "Sim. A LeadForge trabalha com manutenção de sites, incluindo WordPress, além de integrações e automações para conectar o site a outras ferramentas do negócio, como CRM e atendimento no WhatsApp.",
  },
];

export default function DesenvolvimentoModernoPage() {
  const schema = servicoSchema({
    nome: "Criação de Sites e Landing Pages",
    descricao:
      "Desenvolvimento de sites institucionais, landing pages e aplicações web em Next.js e React, com foco em performance, SEO técnico e conversão.",
    path: PAGE_PATH,
    serviceType: "Criação e desenvolvimento de sites profissionais",
    inclui: INCLUI,
  });

  const whatsappUrl = `https://wa.me/${EMPRESA.whatsapp}?text=${encodeURIComponent(
    "Olá! Vim pela página de Criação de Sites e quero um orçamento.",
  )}`;

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }}
      />
      <HeaderHome />
      <main>
        {/* Hero próprio: antes esta rota abria direto com a section da home,
            repetindo o mesmo conteúdo em duas URLs e sem nenhum H1. */}
        <Section background="navy" className="pt-28">
          <Container className="space-y-5">
            <Breadcrumbs
              className="text-navy-100/80"
              trilha={[
                { nome: "Início", path: "/" },
                { nome: "Serviços", path: "/servicos" },
                { nome: "Criação de Sites", path: PAGE_PATH },
              ]}
            />

            <h1 className="max-w-4xl text-3xl font-extrabold leading-tight text-white sm:text-4xl lg:text-5xl">
              Criação de sites profissionais e landing pages que convertem
            </h1>

            {/* Resposta direta à intenção de busca no primeiro parágrafo. */}
            <p className="max-w-3xl text-lg leading-relaxed text-navy-100/85">
              A LeadForge Digital desenvolve sites institucionais, landing pages
              e aplicações web em{" "}
              <strong className="text-white">Next.js</strong> e{" "}
              <strong className="text-white">React</strong> para empresas de{" "}
              {EMPRESA.endereco.cidade} e da Serra Gaúcha. O foco é um site que
              carrega rápido, que o Google consegue ler e que transforma visita
              em contato — e não apenas uma página bonita.
            </p>

            <div className="flex flex-col gap-3 pt-2 sm:flex-row">
              <MetaContactLink
                source="desenvolvimento_hero"
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-7 py-3.5 font-semibold text-white shadow-lg transition-transform hover:scale-[1.03]"
              >
                <MessageCircle className="h-5 w-5" aria-hidden="true" />
                Pedir orçamento de site
              </MetaContactLink>
              <Link
                href="/portfolio"
                className="inline-flex items-center justify-center gap-2 rounded-lg border border-white/30 px-7 py-3.5 font-semibold text-white transition-colors hover:bg-white/10"
              >
                Ver projetos entregues
                <ArrowRight className="h-5 w-5" aria-hidden="true" />
              </Link>
            </div>
          </Container>
        </Section>

        <Section>
          <Container className="grid gap-10 md:grid-cols-2">
            <section aria-labelledby="para-quem">
              <h2
                id="para-quem"
                className="mb-4 text-2xl font-bold text-zinc-900 dark:text-white"
              >
                Para quem é
              </h2>
              <ul className="space-y-3 text-zinc-600 dark:text-zinc-400">
                <li>
                  Empresas sem site, que hoje dependem só das redes sociais para
                  serem encontradas.
                </li>
                <li>
                  Negócios com um site antigo, lento ou que não funciona bem no
                  celular.
                </li>
                <li>
                  Quem vai investir em tráfego pago e precisa de uma landing
                  page preparada para receber a campanha.
                </li>
                <li>
                  Prestadores de serviço que querem ser encontrados no Google
                  pela própria região.
                </li>
              </ul>
            </section>

            <section aria-labelledby="o-que-inclui">
              <h2
                id="o-que-inclui"
                className="mb-4 text-2xl font-bold text-zinc-900 dark:text-white"
              >
                O que está incluído
              </h2>
              <ul className="space-y-3 text-zinc-600 dark:text-zinc-400">
                {INCLUI.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </section>
          </Container>
        </Section>

        {/* Modalidades e serviços complementares — compartilhados com a home. */}
        <DesenvolvimentoSection />
        <BeyondWebsiteSection />

        <Section background="muted">
          <Container className="space-y-10">
            <FaqSection perguntas={PERGUNTAS} />

            <section
              aria-labelledby="servicos-relacionados"
              className="border-t border-zinc-200 pt-8 dark:border-zinc-800"
            >
              <h2
                id="servicos-relacionados"
                className="mb-4 text-xl font-bold text-zinc-900 dark:text-white"
              >
                Serviços relacionados
              </h2>
              <ul className="flex flex-wrap gap-x-6 gap-y-2 text-navy-600 dark:text-cyan-400">
                <li>
                  <Link
                    href="/servicos/wordpress"
                    className="underline-offset-2 hover:underline"
                  >
                    Criação e manutenção de sites em WordPress
                  </Link>
                </li>
                <li>
                  <Link
                    href="/servicos/gestor-trafego"
                    className="underline-offset-2 hover:underline"
                  >
                    Gestão de tráfego pago para trazer visitas
                  </Link>
                </li>
                <li>
                  <Link
                    href="/diagnostico"
                    className="underline-offset-2 hover:underline"
                  >
                    Diagnóstico digital gratuito do seu site
                  </Link>
                </li>
              </ul>
            </section>

            <ServicoLocalLinks
              servico="sites"
              className="border-t border-zinc-200 pt-8 dark:border-zinc-800"
            />
          </Container>
        </Section>

        <Contact />
      </main>
      <Footer />
      <WhatsAppFloat />
    </>
  );
}
