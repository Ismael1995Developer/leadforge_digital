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
import { MarketingSection } from "@website/components/sections/MarketingSection";
import { Contact } from "@website/components/sections/Contact";
import {
  EMPRESA,
  servicoSchema,
  tituloDaPagina,
  type PerguntaFrequente,
} from "@backend/lib/site";
import { ServicoLocalLinks } from "@website/components/shared/ServicoLocalLinks";

const PAGE_PATH = "/servicos/gestor-trafego";

export const metadata: Metadata = {
  // Palavra-chave principal: "gestão de tráfego pago".
  // Secundárias: Google Ads, Meta Ads, anúncios no Instagram, geração de
  // leads, campanhas para pequenas empresas, Caxias do Sul.
  title: tituloDaPagina(
    "Gestão de Tráfego Pago em Caxias do Sul: Google Ads e Meta Ads",
  ),
  description:
    "Gestão de tráfego pago em Caxias do Sul para pequenas empresas: campanhas de Google Ads e Meta Ads criadas, monitoradas e otimizadas para gerar leads qualificados. Peça uma proposta.",
  keywords: [
    "gestão de tráfego pago",
    "gestão de Google Ads",
    "gestão de Meta Ads",
    "anúncios no Instagram",
    "geração de leads",
    "tráfego pago para pequenas empresas",
    "agência de tráfego pago Caxias do Sul",
  ],
  alternates: { canonical: PAGE_PATH },
  openGraph: {
    type: "website",
    locale: "pt_BR",
    siteName: EMPRESA.nome,
    url: PAGE_PATH,
    title:
      "Gestão de Tráfego Pago em Caxias do Sul: Google Ads e Meta Ads | LeadForge Digital",
    description:
      "Campanhas de Google Ads e Meta Ads orientadas a leads e vendas, com acompanhamento de resultados e otimização contínua.",
    images: ["/og-image.jpg"],
  },
  twitter: {
    title:
      "Gestão de Tráfego Pago em Caxias do Sul: Google Ads e Meta Ads | LeadForge Digital",
  },
};

/** O que a gestão de tráfego entrega — base do OfferCatalog no JSON-LD. */
const INCLUI = [
  "Definição de público-alvo e personas",
  "Criação das campanhas no Google Ads e no Meta Ads",
  "Formulários e páginas de captura de leads",
  "Acompanhamento de métricas e comportamento do usuário",
  "Otimização contínua com foco em custo por lead",
] as const;

const PERGUNTAS: readonly PerguntaFrequente[] = [
  {
    pergunta: "O que é gestão de tráfego pago?",
    resposta:
      "Gestão de tráfego pago é o trabalho de planejar, criar e otimizar anúncios em plataformas como Google Ads e Meta Ads (Facebook e Instagram) para levar pessoas interessadas até o seu negócio. Diferente de impulsionar uma publicação, envolve definir público, acompanhar métricas e ajustar as campanhas continuamente para reduzir o custo por lead.",
  },
  {
    pergunta: "Qual a diferença entre Google Ads e Meta Ads?",
    resposta:
      "No Google Ads o anúncio aparece para quem já está procurando pelo que você vende — a intenção de compra costuma ser mais alta. No Meta Ads (Facebook e Instagram) o anúncio aparece para um público que ainda não está buscando ativamente, o que funciona melhor para gerar demanda e apresentar o negócio. As duas plataformas se complementam e podem rodar juntas.",
  },
  {
    pergunta: "Como funciona a gestão de tráfego pago na LeadForge?",
    resposta:
      "Começamos identificando o público ideal por meio de pesquisa e definição de personas. Em seguida criamos as campanhas no Google Ads e no Meta Ads e os formulários de captura. Com as campanhas no ar, acompanhamos as métricas e o comportamento dos visitantes e ajustamos os anúncios de forma contínua, com foco em conversões.",
  },
  {
    pergunta: "Quanto preciso investir em anúncios?",
    resposta:
      "O investimento em mídia é definido caso a caso: depende do serviço anunciado, da concorrência e da região atendida. Esse valor é pago diretamente ao Google e à Meta, e é separado do trabalho de gestão. Fale com a gente pelo WhatsApp para receber uma recomendação de verba para o seu cenário.",
  },
  {
    pergunta: "Preciso ter um site para anunciar?",
    resposta:
      "Não necessariamente, mas ajuda bastante. É possível captar contatos por formulários dentro das próprias plataformas de anúncio. Ainda assim, uma landing page ou um site bem estruturado costuma converter melhor e dá mais controle sobre a mensagem — a LeadForge também desenvolve essas páginas.",
  },
];

export default function GestorTrafegoPage() {
  const schema = servicoSchema({
    nome: "Gestão de Tráfego Pago",
    descricao:
      "Criação, gestão e otimização de campanhas de Google Ads e Meta Ads para pequenas empresas gerarem leads qualificados.",
    path: PAGE_PATH,
    serviceType: "Gestão de tráfego pago (Google Ads e Meta Ads)",
    inclui: INCLUI,
  });

  const whatsappUrl = `https://wa.me/${EMPRESA.whatsapp}?text=${encodeURIComponent(
    "Olá! Vim pela página de Gestão de Tráfego e quero uma proposta de Google Ads / Meta Ads.",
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
                { nome: "Gestão de Tráfego Pago", path: PAGE_PATH },
              ]}
            />

            <h1 className="max-w-4xl text-3xl font-extrabold leading-tight text-white sm:text-4xl lg:text-5xl">
              Gestão de tráfego pago para atrair clientes no Google e no
              Instagram
            </h1>

            {/* Resposta direta à intenção de busca logo no primeiro parágrafo:
                é o trecho que mecanismos de resposta tendem a citar. */}
            <p className="max-w-3xl text-lg leading-relaxed text-navy-100/85">
              A LeadForge Digital cria e gerencia campanhas de{" "}
              <strong className="text-white">Google Ads</strong> e{" "}
              <strong className="text-white">Meta Ads</strong> para pequenos
              negócios de {EMPRESA.endereco.cidade} e da Serra Gaúcha. Definimos
              o público, colocamos os anúncios no ar, acompanhamos as métricas e
              ajustamos as campanhas continuamente — o objetivo é lead
              qualificado, não curtida.
            </p>

            <div className="flex flex-col gap-3 pt-2 sm:flex-row">
              <MetaContactLink
                source="gestor_trafego_hero"
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-7 py-3.5 font-semibold text-white shadow-lg transition-transform hover:scale-[1.03]"
              >
                <MessageCircle className="h-5 w-5" aria-hidden="true" />
                Pedir proposta de tráfego pago
              </MetaContactLink>
              <Link
                href="/servicos"
                className="inline-flex items-center justify-center gap-2 rounded-lg border border-white/30 px-7 py-3.5 font-semibold text-white transition-colors hover:bg-white/10"
              >
                Ver todos os serviços
                <ArrowRight className="h-5 w-5" aria-hidden="true" />
              </Link>
            </div>
          </Container>
        </Section>

        {/* Blocos semânticos: "para quem é" e "o que está incluído" são as
            perguntas que a pessoa faz antes de pedir orçamento. */}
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
                  Pequenos negócios que dependem de indicação e querem uma fonte
                  previsível de contatos.
                </li>
                <li>
                  Empresas que já tentaram impulsionar publicações e não
                  conseguiram medir o retorno.
                </li>
                <li>
                  Prestadores de serviço que precisam aparecer no Google no
                  momento em que o cliente está buscando.
                </li>
                <li>
                  Comércios da Serra Gaúcha que querem atrair clientes da
                  própria região.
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

        {/* Detalhamento do processo — componente compartilhado com a home. */}
        <MarketingSection />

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
                    href="/servicos/desenvolvimento-moderno"
                    className="underline-offset-2 hover:underline"
                  >
                    Criação de sites e landing pages que convertem
                  </Link>
                </li>
                <li>
                  <Link
                    href="/crm-whatsapp-ia"
                    className="underline-offset-2 hover:underline"
                  >
                    CRM com IA no WhatsApp para atender os leads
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
              servico="trafego"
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
