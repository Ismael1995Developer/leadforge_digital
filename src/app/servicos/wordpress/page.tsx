import type { Metadata } from "next";
import HeaderHome from "@website/components/layout/HeaderHome";
import { Footer } from "@website/components/layout/Footer";
import { WhatsAppFloat } from "@website/components/shared/WhatsAppFloat";
import { Breadcrumbs } from "@website/components/shared/Breadcrumbs";
import { FaqSection } from "@website/components/shared/FaqSection";
import { Container } from "@frontend/components/ui/Container";
import { Section } from "@frontend/components/ui/Section";
import { ServiceSalesTemplate } from "@website/components/templates/ServiceSalesTemplate";
import { Contact } from "@website/components/sections/Contact";
import {
  EMPRESA,
  servicoSchema,
  tituloDaPagina,
  type PerguntaFrequente,
} from "@backend/lib/site";

const PAGE_PATH = "/servicos/wordpress";

export const metadata: Metadata = {
  // Palavra-chave principal: "criação de sites em WordPress".
  // Secundárias: manutenção de sites WordPress, site institucional, blog,
  // WooCommerce, SEO para empresas.
  title: tituloDaPagina(
    "Criação e Manutenção de Sites em WordPress em Caxias do Sul",
  ),
  description:
    "Criação e manutenção de sites em WordPress em Caxias do Sul: institucionais, blogs e lojas WooCommerce, otimizados para o Google e fáceis de atualizar sem depender de código.",
  keywords: [
    "criação de sites em WordPress",
    "manutenção de sites WordPress",
    "site institucional WordPress",
    "loja WooCommerce",
    "blog otimizado para SEO",
    // "desenvolvimento de sites" é da página de sites em Next.js
    // (/servicos/desenvolvimento-moderno) — aqui, só termos de WordPress.
  ],
  alternates: { canonical: PAGE_PATH },
  openGraph: {
    type: "website",
    locale: "pt_BR",
    siteName: EMPRESA.nome,
    url: PAGE_PATH,
    title:
      "Criação e Manutenção de Sites em WordPress em Caxias do Sul | LeadForge Digital",
    description:
      "Sites institucionais, blogs e lojas em WordPress, com foco em SEO, velocidade e autonomia para o cliente.",
    images: ["/og-image.jpg"],
  },
  twitter: {
    title:
      "Criação e Manutenção de Sites em WordPress em Caxias do Sul | LeadForge Digital",
  },
};

const INCLUI = [
  "Site institucional, blog ou loja WooCommerce em WordPress",
  "Layout responsivo e otimização de velocidade",
  "Estrutura preparada para SEO e publicação de conteúdo",
  "Painel para o cliente atualizar o próprio site",
  "Manutenção e atualizações de segurança",
] as const;

const PERGUNTAS: readonly PerguntaFrequente[] = [
  {
    pergunta: "Por que escolher WordPress?",
    resposta:
      "WordPress é indicado quando o cliente quer autonomia para atualizar o próprio site — publicar artigos, trocar textos e imagens — sem precisar de um desenvolvedor a cada mudança. Também tem um ecossistema grande de recursos prontos, o que reduz o tempo de entrega em projetos de conteúdo e loja.",
  },
  {
    pergunta: "Consigo atualizar o site sozinho depois de pronto?",
    resposta:
      "Sim. A entrega inclui o painel do WordPress, onde você edita textos, imagens e publica novos conteúdos. É exatamente a vantagem da plataforma em relação a um site totalmente sob medida.",
  },
  {
    pergunta: "O que envolve a manutenção de um site WordPress?",
    resposta:
      "Manutenção envolve manter o WordPress, o tema e os plugins atualizados, acompanhar a segurança do site e corrigir problemas que apareçam. Sites em WordPress sem atualização ficam vulneráveis com o tempo, por isso a manutenção é um serviço contínuo e não uma tarefa única.",
  },
  {
    pergunta: "WordPress ou site em Next.js: qual escolher?",
    resposta:
      "WordPress compensa quando a prioridade é autonomia de publicação e volume de conteúdo. Next.js compensa quando a prioridade é desempenho máximo e controle fino sobre SEO técnico e conversão. A LeadForge trabalha com os dois e indica o mais adequado depois de entender o objetivo do projeto.",
  },
];

export default function WordPressPage() {
  const schema = servicoSchema({
    nome: "Criação e Manutenção de Sites em WordPress",
    descricao:
      "Criação de sites institucionais, blogs e lojas WooCommerce em WordPress, com manutenção e otimização para SEO e velocidade.",
    path: PAGE_PATH,
    serviceType: "Criação e manutenção de sites em WordPress",
    inclui: INCLUI,
  });

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }}
      />
      <HeaderHome />
      <main>
        <Section background="navy" className="py-6 pt-28">
          <Container>
            <Breadcrumbs
              className="text-navy-100/80"
              trilha={[
                { nome: "Início", path: "/" },
                { nome: "Serviços", path: "/servicos" },
                { nome: "Sites em WordPress", path: PAGE_PATH },
              ]}
            />
          </Container>
        </Section>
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

        <Section background="muted">
          <Container>
            <FaqSection perguntas={PERGUNTAS} />
          </Container>
        </Section>

        <Contact />
      </main>
      <Footer />
      <WhatsAppFloat />
    </>
  );
}
