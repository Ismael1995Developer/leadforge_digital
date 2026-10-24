import type { Metadata } from "next";
import Link from "next/link";
import { HeaderHome } from "@website/components/layout/HeaderHome";
import { Footer } from "@website/components/layout/Footer";
import { Container } from "@frontend/components/ui/Container";
import { Section } from "@frontend/components/ui/Section";
import { EMPRESA } from "@backend/lib/site";
import {
  Bot,
  Search,
  Users,
  FileText,
  ShieldCheck,
  Lock,
  Ban,
  Mail,
  Phone,
  Sparkles,
} from "lucide-react";

const BASE_URL = "https://leadforgedigital.com.br";
const PAGE_PATH = "/google-ads-mcp";

// O nome abaixo precisa ser IDÊNTICO ao "App name" configurado na tela de
// consentimento OAuth do Google Cloud Console — é exatamente essa
// correspondência que o Google cobra na verificação do app.
const NOME_APP = "LeadForge Digital — Conector MCP para Google Ads";

export const metadata: Metadata = {
  // Sem a marca no fim: o template do layout raiz já anexa "| LeadForge Digital".
  title: "Conector MCP para Google Ads",
  description:
    "O que é e como funciona o conector MCP da LeadForge Digital que permite assistentes de IA (como o Claude) consultarem dados do Google Ads em modo somente leitura.",
  alternates: { canonical: PAGE_PATH },
  openGraph: {
    type: "website",
    locale: "pt_BR",
    siteName: "LeadForge Digital",
    url: `${BASE_URL}${PAGE_PATH}`,
    title: NOME_APP,
    description:
      "Conector que permite assistentes de IA consultarem contas do Google Ads em modo somente leitura, com autorização OAuth do próprio usuário.",
  },
};

const FERRAMENTAS = [
  {
    icon: Users,
    titulo: "Listar contas acessíveis",
    descricao:
      "Mostra quais contas do Google Ads a autorização concedida permite consultar.",
  },
  {
    icon: Search,
    titulo: "Consultar campanhas e métricas",
    descricao:
      "Executa consultas de leitura (GAQL) para ler campanhas, grupos de anúncios, métricas e segmentos — nunca para alterá-los.",
  },
  {
    icon: FileText,
    titulo: "Consultar metadados",
    descricao:
      "Lê a estrutura de campos e tipos de recursos da API do Google Ads, para ajudar a IA a montar consultas corretas.",
  },
];

export default function GoogleAdsMcpPage() {
  const softwareSchema = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: NOME_APP,
    applicationCategory: "BusinessApplication",
    operatingSystem: "Web",
    description:
      "Conector MCP (Model Context Protocol) que permite assistentes de inteligência artificial consultarem, em modo somente leitura, contas do Google Ads autorizadas pelo próprio usuário via OAuth do Google.",
    url: `${BASE_URL}${PAGE_PATH}`,
    publisher: {
      "@type": "Organization",
      name: EMPRESA.nome,
      url: EMPRESA.url,
    },
  };

  const breadcrumbSchema = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Início", item: BASE_URL },
      {
        "@type": "ListItem",
        position: 2,
        name: NOME_APP,
        item: `${BASE_URL}${PAGE_PATH}`,
      },
    ],
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(softwareSchema) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbSchema) }}
      />

      <HeaderHome />
      <main>
        {/* HERO */}
        <Section background="navy" className="relative overflow-hidden pt-28">
          <div className="pointer-events-none absolute -right-32 top-10 h-96 w-96 rounded-full bg-cyan-500/10 blur-3xl" />
          <Container className="relative z-10">
            <span className="mb-5 inline-flex items-center gap-2 rounded-full border border-cyan-400/30 bg-cyan-400/10 px-4 py-2 text-sm font-semibold text-cyan-300">
              <Sparkles className="h-4 w-4" />
              Ferramenta interna de IA
            </span>
            <h1 className="mb-5 max-w-3xl text-4xl font-extrabold leading-tight text-white sm:text-5xl">
              {NOME_APP}
            </h1>
            <p className="max-w-2xl text-lg leading-relaxed text-navy-100/80">
              Um conector que permite que assistentes de inteligência artificial
              — como o Claude — consultem dados de contas do Google Ads, em{" "}
              <strong className="text-white">modo somente leitura</strong>,
              apenas depois que o próprio titular da conta autoriza o acesso
              pela tela oficial de login do Google.
            </p>
          </Container>
        </Section>

        {/* O QUE FAZ */}
        <Section background="muted">
          <Container>
            <div className="mb-14 text-center">
              <h2 className="mb-4 text-3xl font-bold text-navy-900 sm:text-4xl">
                O que a IA consegue fazer
              </h2>
              <p className="mx-auto max-w-2xl text-lg text-gray-600">
                Três operações, todas de leitura. Nenhuma delas cria, altera,
                pausa ou exclui qualquer coisa na conta do Google Ads.
              </p>
            </div>

            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {FERRAMENTAS.map((f) => {
                const Icon = f.icon;
                return (
                  <div
                    key={f.titulo}
                    className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm"
                  >
                    <div className="mb-4 inline-flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-500 to-navy-500">
                      <Icon className="h-6 w-6 text-white" />
                    </div>
                    <h3 className="mb-2 text-lg font-bold text-navy-900">
                      {f.titulo}
                    </h3>
                    <p className="text-sm leading-relaxed text-gray-600">
                      {f.descricao}
                    </p>
                  </div>
                );
              })}
            </div>
          </Container>
        </Section>

        {/* O QUE NÃO FAZ + SEGURANÇA */}
        <Section background="default">
          <Container>
            <div className="grid gap-8 md:grid-cols-2">
              <div className="rounded-2xl border border-red-200 bg-red-50 p-8 dark:border-red-900/40 dark:bg-red-900/10">
                <div className="mb-4 inline-flex h-12 w-12 items-center justify-center rounded-xl bg-red-500">
                  <Ban className="h-6 w-6 text-white" />
                </div>
                <h3 className="mb-3 text-xl font-bold text-navy-900">
                  O que a IA nunca faz
                </h3>
                <ul className="space-y-2 text-gray-700">
                  <li>Criar, editar, pausar ou excluir campanhas</li>
                  <li>Alterar orçamentos, lances ou configurações</li>
                  <li>Acessar contas além das autorizadas pelo usuário</li>
                </ul>
                <p className="mt-4 text-sm text-gray-500">
                  Não existe nenhuma ferramenta de escrita habilitada nesta
                  versão do conector — não é uma opção desligada, é uma
                  ferramenta que simplesmente não foi construída.
                </p>
              </div>

              <div className="rounded-2xl border border-gray-200 bg-white p-8">
                <div className="mb-4 inline-flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-500 to-navy-500">
                  <ShieldCheck className="h-6 w-6 text-white" />
                </div>
                <h3 className="mb-3 text-xl font-bold text-navy-900">
                  Como a autorização funciona
                </h3>
                <ul className="space-y-2 text-gray-700">
                  <li className="flex gap-2">
                    <Lock className="h-5 w-5 flex-shrink-0 text-cyan-600" />
                    <span>
                      O login é feito na tela oficial do Google, nunca dentro do
                      assistente de IA.
                    </span>
                  </li>
                  <li className="flex gap-2">
                    <Bot className="h-5 w-5 flex-shrink-0 text-cyan-600" />
                    <span>
                      O assistente de IA recebe apenas um token de acesso
                      concedido explicitamente pelo usuário.
                    </span>
                  </li>
                  <li className="flex gap-2">
                    <ShieldCheck className="h-5 w-5 flex-shrink-0 text-cyan-600" />
                    <span>
                      O acesso pode ser revogado a qualquer momento em
                      myaccount.google.com/permissions.
                    </span>
                  </li>
                </ul>
              </div>
            </div>
          </Container>
        </Section>

        {/* QUEM OPERA + CONTATO */}
        <Section background="muted">
          <Container>
            <div className="mx-auto max-w-2xl rounded-2xl border border-gray-200 bg-white p-8 text-center">
              <h2 className="mb-3 text-2xl font-bold text-navy-900">
                Operado pela {EMPRESA.nome}
              </h2>
              <p className="mb-6 text-gray-600">
                Este conector é uma ferramenta interna, usada pela própria
                equipe da {EMPRESA.nome} para consultar, com apoio de IA, os
                dados das contas de Google Ads que administra. Leia também
                nossos{" "}
                <Link
                  href="/politicas/termos"
                  className="font-semibold text-cyan-700 underline underline-offset-2"
                >
                  Termos de Uso
                </Link>{" "}
                e nossa{" "}
                <Link
                  href="/politicas/privacidade"
                  className="font-semibold text-cyan-700 underline underline-offset-2"
                >
                  Política de Privacidade
                </Link>
                .
              </p>
              <div className="flex flex-col items-center gap-2 text-gray-700">
                <div className="flex items-center gap-2">
                  <Mail className="h-5 w-5 text-cyan-600" />
                  <a
                    href={`mailto:${EMPRESA.email}`}
                    className="underline underline-offset-2 hover:text-cyan-700"
                  >
                    {EMPRESA.email}
                  </a>
                </div>
                <div className="flex items-center gap-2">
                  <Phone className="h-5 w-5 text-cyan-600" />
                  <span>{EMPRESA.telefone}</span>
                </div>
              </div>
            </div>
          </Container>
        </Section>
      </main>
      <Footer />
    </>
  );
}
