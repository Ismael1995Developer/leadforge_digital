import type { Metadata } from "next";
import { Section } from "@frontend/components/ui/Section";
import { Container } from "@frontend/components/ui/Container";
import { Button } from "@frontend/components/ui/Button";

export const metadata: Metadata = {
  title:
    "Portfólio e criação de sites profissionais | Desenvolvedor Front-end | Serra Gaúcha e Grande Porto Alegre",
  description:
    "Portfólio e serviços de desenvolvimento front-end em WordPress e React/Next.js, focados em performance, SEO e conversão para negócios da Serra Gaúcha e Grande Porto Alegre.",
};

export default function HomePage() {
  return (
    <div className="min-h-screen bg-gradient-to-br from-zinc-950 via-zinc-900 to-zinc-950 text-white">
      {/* HERO */}
      <Section className="pt-24 pb-16 bg-transparent">
        <Container size="lg" className="text-center space-y-6">
          <span className="inline-flex px-4 py-1 rounded-full text-xs font-semibold bg-white/10">
            Serra Gaúcha • Grande Porto Alegre
          </span>
          <h1 className="text-4xl sm:text-5xl lg:text-6xl font-bold leading-tight">
            Portfólio e criação de sites profissionais para negócios da Serra
            Gaúcha e Grande Porto Alegre
          </h1>
          <p className="text-lg sm:text-xl text-zinc-200 max-w-3xl mx-auto">
            Desenvolvimento de sites em WordPress e React/Next.js, landing pages
            de alta conversão, produtos digitais com venda automatizada e
            projetos técnicos em energia solar e elétrica.
          </p>
          <div className="flex flex-wrap justify-center gap-4">
            <Button size="lg" variant="gradient" asChild>
              <a href="/criacao-de-sites">Solicitar orçamento</a>
            </Button>
            <Button size="lg" variant="outline" asChild>
              <a href="#pilares">Ver soluções</a>
            </Button>
            <Button size="lg" variant="ghost" asChild>
              <a
                href="https://wa.me/5551999999999"
                target="_blank"
                rel="noreferrer"
              >
                Falar no WhatsApp
              </a>
            </Button>
          </div>
        </Container>
      </Section>

      {/* 3 PILARES */}
      <Section id="pilares" className="bg-zinc-950/60">
        <Container size="lg" className="grid gap-6 md:grid-cols-3">
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-6 space-y-3">
            <h2 className="text-xl font-semibold">Criação de Sites</h2>
            <p className="text-sm text-zinc-300">
              Sites institucionais e landing pages em WordPress e React/Next.js
              focados em desempenho e SEO.
            </p>
            <Button variant="ghost" size="sm" asChild>
              <a href="/criacao-de-sites">Ver detalhes</a>
            </Button>
          </div>

          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-6 space-y-3">
            <h2 className="text-xl font-semibold">Projetos Técnicos</h2>
            <p className="text-sm text-zinc-300">
              Projetos fotovoltaicos e elétricos com foco em conformidade
              técnica e documentação completa.
            </p>
            <Button variant="ghost" size="sm" asChild>
              <a href="/servicos-dev/energia-solar">Ver projetos técnicos</a>
            </Button>
          </div>
        </Container>
      </Section>

      {/* NICHOS */}
      <Section className="bg-zinc-950">
        <Container size="lg" className="space-y-8">
          <div className="text-center space-y-2">
            <h2 className="text-2xl sm:text-3xl font-bold">
              Sites pensados para serviços locais
            </h2>
            <p className="text-zinc-300">
              Foco em advogados, eletricistas, pequenos negócios e prestadores
              de serviço que precisam ser encontrados na região.
            </p>
          </div>

          <div className="grid gap-6 md:grid-cols-4">
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-2">
              <h3 className="font-semibold">Sites para Advogados</h3>
              <p className="text-xs text-zinc-300">
                Estrutura pensada para escritórios, com foco em credibilidade e
                captação de contatos.
              </p>
              <a
                href="/sites-para-advogados"
                className="text-xs text-indigo-400 hover:text-indigo-300"
              >
                Ver mais
              </a>
            </div>

            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-2">
              <h3 className="font-semibold">Sites para Eletricistas</h3>
              <p className="text-xs text-zinc-300">
                Páginas otimizadas para serviços urgentes e orçamentos rápidos.
              </p>
              <a
                href="/sites-para-eletricistas"
                className="text-xs text-indigo-400 hover:text-indigo-300"
              >
                Ver mais
              </a>
            </div>

            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-2">
              <h3 className="font-semibold">Pequenos Negócios</h3>
              <p className="text-xs text-zinc-300">
                Restaurantes, lojas, studios e negócios locais com presença
                digital enxuta e eficiente.
              </p>
              <a
                href="/sites-para-pequenos-negocios"
                className="text-xs text-indigo-400 hover:text-indigo-300"
              >
                Ver mais
              </a>
            </div>

            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-2">
              <h3 className="font-semibold">Landing Pages Locais</h3>
              <p className="text-xs text-zinc-300">
                Landing pages para campanhas em anúncios e ofertas específicas
                por cidade.
              </p>
              <a
                href="/landing-pages-para-servicos-locais"
                className="text-xs text-indigo-400 hover:text-indigo-300"
              >
                Ver mais
              </a>
            </div>
          </div>
        </Container>
      </Section>

      {/* WP vs NEXT */}
      <Section className="bg-zinc-950/80 border-t border-zinc-800">
        <Container
          size="lg"
          className="grid gap-8 md:grid-cols-[1.2fr,1.2fr] items-start"
        >
          <div className="space-y-4">
            <h2 className="text-2xl sm:text-3xl font-bold">
              WordPress ou React/Next.js?
            </h2>
            <p className="text-zinc-300 text-sm sm:text-base">
              As duas modalidades continuam no seu portfólio, mas com usos bem
              definidos. A ideia é sempre escolher a tecnologia certa para o
              estágio atual do negócio.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5 space-y-2">
              <span className="text-xs font-semibold text-emerald-400">
                WordPress
              </span>
              <h3 className="font-semibold text-sm sm:text-base">
                Sites institucionais e conteúdo
              </h3>
              <ul className="mt-2 space-y-1 text-xs text-zinc-300">
                <li>• Painel simples para editar textos e páginas</li>
                <li>• Ideal para pequenas empresas e profissionais liberais</li>
                <li>• Excelente custo-benefício para começar rápido</li>
              </ul>
            </div>

            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5 space-y-2">
              <span className="text-xs font-semibold text-sky-400">
                React / Next.js
              </span>
              <h3 className="font-semibold text-sm sm:text-base">
                Performance e controle máximo
              </h3>
              <ul className="mt-2 space-y-1 text-xs text-zinc-300">
                <li>• Front-end ultra rápido com SEO técnico refinado</li>
                <li>• Ideal para landing pages agressivas de conversão</li>
                <li>• Mais flexibilidade para personalizar cada detalhe</li>
              </ul>
            </div>
          </div>
        </Container>
      </Section>

      {/* SEO REGIONAL */}
      <Section className="bg-zinc-950">
        <Container size="lg" className="space-y-6">
          <div className="space-y-2 text-center">
            <h2 className="text-2xl sm:text-3xl font-bold">
              Foco em Serra Gaúcha e Grande Porto Alegre
            </h2>
            <p className="text-sm sm:text-base text-zinc-300 max-w-3xl mx-auto">
              Páginas pensadas para ranquear em buscas locais, combinando SEO
              técnico com conteúdo alinhado ao seu nicho e à sua cidade.
            </p>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-3">
              <h3 className="font-semibold">Serra Gaúcha</h3>
              <p className="text-xs text-zinc-300">
                Cidades com foco em negócios locais, turismo, serviços e
                profissionais liberais.
              </p>
              <div className="flex flex-wrap gap-2 mt-2 text-xs">
                <a
                  href="/serra-gaucha/caxias-do-sul"
                  className="px-3 py-1 rounded-full border border-zinc-700 hover:border-indigo-500 hover:text-indigo-300"
                >
                  Caxias do Sul
                </a>
                <a
                  href="/serra-gaucha/bento-goncalves"
                  className="px-3 py-1 rounded-full border border-zinc-700 hover:border-indigo-500 hover:text-indigo-300"
                >
                  Bento Gonçalves
                </a>
              </div>
            </div>

            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-3">
              <h3 className="font-semibold">Grande Porto Alegre</h3>
              <p className="text-xs text-zinc-300">
                Estrutura para empresas da capital e região metropolitana com
                foco em geração de leads.
              </p>
              <div className="flex flex-wrap gap-2 mt-2 text-xs">
                <a
                  href="/grande-porto-alegre/porto-alegre"
                  className="px-3 py-1 rounded-full border border-zinc-700 hover:border-indigo-500 hover:text-indigo-300"
                >
                  Porto Alegre
                </a>
              </div>
            </div>
          </div>
        </Container>
      </Section>

      {/* COMBOS */}
      <Section className="bg-zinc-950/80 border-t border-zinc-800">
        <Container size="lg" className="space-y-6">
          <div className="text-center space-y-2">
            <h2 className="text-2xl sm:text-3xl font-bold">
              Combos pensados para o estágio do seu negócio
            </h2>
            <p className="text-sm sm:text-base text-zinc-300">
              Comece com uma landing page essencial ou vá direto para um site
              completo em WordPress ou React/Next.js.
            </p>
          </div>

          <div className="grid gap-4 md:grid-cols-4">
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5 space-y-2">
              <h3 className="font-semibold text-sm">Landing Page Essencial</h3>
              <p className="text-xs text-zinc-300">
                Ideal para validar uma oferta específica ou campanha de tráfego
                pago.
              </p>
            </div>
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5 space-y-2">
              <h3 className="font-semibold text-sm">
                Site WordPress Profissional
              </h3>
              <p className="text-xs text-zinc-300">
                Site institucional completo com blog e painel de edição.
              </p>
            </div>
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5 space-y-2">
              <h3 className="font-semibold text-sm">
                Site React/Next.js Profissional
              </h3>
              <p className="text-xs text-zinc-300">
                Front-end de alta performance com SEO técnico avançado.
              </p>
            </div>
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5 space-y-2">
              <h3 className="font-semibold text-sm">Projeto Personalizado</h3>
              <p className="text-xs text-zinc-300">
                Escopo sob medida para projetos que fogem do padrão.
              </p>
            </div>
          </div>
        </Container>
      </Section>

      {/* PROVA SOCIAL */}
      <Section className="bg-zinc-950">
        <Container size="lg" className="space-y-8">
          <div className="text-center space-y-2">
            <h2 className="text-2xl sm:text-3xl font-bold">
              Resultados e projetos reais
            </h2>
            <p className="text-sm sm:text-base text-zinc-300 max-w-3xl mx-auto">
              Sites, landing pages e projetos técnicos já entregues para
              negócios locais, escritórios e projetos específicos.
            </p>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-2">
              <h3 className="text-sm font-semibold">
                Karine Paulino Advocacia
              </h3>
              <p className="text-xs text-zinc-300">
                Site jurídico com foco em credibilidade e captação de contatos
                qualificados.
              </p>
            </div>

            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-2">
              <h3 className="text-sm font-semibold">UltraTech Sistemas</h3>
              <p className="text-xs text-zinc-300">
                Interface front-end para sistema técnico com foco em usabilidade
                e performance.
              </p>
            </div>

            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-2">
              <h3 className="text-sm font-semibold">Projetos locais</h3>
              <p className="text-xs text-zinc-300">
                Landing pages e sites para pequenos negócios, campanhas e
                serviços regionais.
              </p>
            </div>
          </div>
        </Container>
      </Section>

      {/* CTA FINAL */}
      <Section className="bg-gradient-to-r from-indigo-700 via-purple-600 to-pink-600">
        <Container size="lg" className="text-center space-y-6 text-white">
          <h2 className="text-2xl sm:text-3xl font-bold">
            Vamos estruturar seu próximo projeto?
          </h2>
          <p className="text-sm sm:text-base text-indigo-100 max-w-2xl mx-auto">
            Seja para criar um site profissional, lançar um produto digital ou
            organizar um projeto técnico, você já tem uma base pronta para
            crescer com foco em resultado e região.
          </p>
          <div className="flex flex-wrap justify-center gap-4">
            <Button size="lg" variant="secondary" asChild>
              <a href="/criacao-de-sites">Quero um site profissional</a>
            </Button>
            <Button size="lg" variant="outline" asChild>
              <a href="/portfolio">Ver portfólio completo</a>
            </Button>
            <Button size="lg" variant="ghost" asChild>
              <a
                href="https://wa.me/5551999999999"
                target="_blank"
                rel="noreferrer"
              >
                Falar no WhatsApp
              </a>
            </Button>
          </div>
        </Container>
      </Section>
    </div>
  );
}
