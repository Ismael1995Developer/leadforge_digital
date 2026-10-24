import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, CheckCircle2 } from "lucide-react";
import HeaderHome from "@website/components/layout/HeaderHome";
import { Footer } from "@website/components/layout/Footer";
import { WhatsAppFloat } from "@website/components/shared/WhatsAppFloat";
import { Breadcrumbs } from "@website/components/shared/Breadcrumbs";
import { Container } from "@frontend/components/ui/Container";
import { Section } from "@frontend/components/ui/Section";
import { Pacotes } from "@website/components/sections/Pacotes";
import { getProduto, plansOf, produtoPath } from "@website/content/produtos";
import { listPublicSitePackages } from "@backend/lib/sitePackages/repository";
import { EMPRESA } from "@backend/lib/site";

/**
 * Página de produto (PR 5A.11) — conteúdo de `content/produtos`, planos do
 * `SitePackage` (preço, trial, CTA e checkout são os do pacote / do 4E). O
 * nome do fornecedor não existe aqui. Dinâmica: os planos vêm do banco.
 */
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params;
  const produto = getProduto(slug);
  if (!produto)
    return { title: "Produto não encontrado", robots: { index: false } };
  const path = produtoPath(produto.slug);
  return {
    // A marca é anexada pelo template do layout raiz.
    title: produto.seo.title,
    description: produto.seo.description,
    keywords: produto.seo.keywords,
    alternates: { canonical: path },
    openGraph: {
      type: "website",
      locale: "pt_BR",
      siteName: EMPRESA.nome,
      url: path,
      title: `${produto.name} | ${EMPRESA.nome}`,
      description: produto.seo.description,
      images: ["/og-image.jpg"],
    },
  };
}

export default async function ProdutoPage({ params }: Params) {
  const { slug } = await params;
  const produto = getProduto(slug);
  if (!produto) notFound();

  const packages = await listPublicSitePackages({ slugs: produto.planSlugs });
  const plans = plansOf(produto, packages);
  const path = produtoPath(produto.slug);

  const faqSchema =
    produto.faq.length > 0
      ? {
          "@context": "https://schema.org",
          "@type": "FAQPage",
          mainEntity: produto.faq.map((item) => ({
            "@type": "Question",
            name: item.question,
            acceptedAnswer: { "@type": "Answer", text: item.answer },
          })),
        }
      : null;

  return (
    <>
      <HeaderHome />
      <main>
        <Section className="relative overflow-hidden bg-gradient-to-br from-navy-950 via-navy-900 to-navy-800 pt-28 lg:pt-36">
          <Container className="relative z-10 space-y-6">
            <Breadcrumbs
              className="text-navy-100/80"
              trilha={[
                { nome: "Início", path: "/" },
                { nome: produto.name, path },
              ]}
            />
            {produto.hero.badge && (
              <span className="inline-flex items-center gap-2 rounded-full border border-cyan-400/30 bg-cyan-400/10 px-4 py-2 text-sm font-semibold text-cyan-300">
                {produto.hero.badge}
              </span>
            )}
            <h1 className="max-w-4xl text-4xl font-extrabold leading-[1.1] tracking-tight text-white sm:text-5xl lg:text-6xl">
              {produto.hero.headline}
            </h1>
            <p className="max-w-3xl text-lg leading-relaxed text-navy-100/85 sm:text-xl">
              {produto.hero.subheadline}
            </p>
            <Link
              href={plans.length > 0 ? "#planos" : "/contato"}
              className="group inline-flex items-center rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-6 py-3 font-semibold text-white shadow"
            >
              {plans.length > 0 ? "Ver planos" : "Falar com a equipe"}
              <ArrowRight className="ml-2 h-4 w-4 transition-transform group-hover:translate-x-1" />
            </Link>
          </Container>
        </Section>

        {produto.benefits.length > 0 && (
          <Section>
            <Container>
              <h2 className="mb-10 text-center text-3xl font-bold text-navy-900 sm:text-4xl">
                Por que escolher {produto.name}
              </h2>
              <ul className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
                {produto.benefits.map((benefit) => (
                  <li
                    key={benefit.title}
                    className="rounded-2xl border border-zinc-200 p-6"
                  >
                    <CheckCircle2 className="mb-3 h-6 w-6 text-cyan-500" />
                    <h3 className="text-lg font-bold text-navy-900">
                      {benefit.title}
                    </h3>
                    <p className="mt-2 text-sm text-navy-800/80">
                      {benefit.text}
                    </p>
                  </li>
                ))}
              </ul>
            </Container>
          </Section>
        )}

        <Pacotes
          sitePackages={plans}
          id="planos"
          title={`Planos ${produto.name}`}
          description="Escolha o plano e comece agora. Preço, período e condições aparecem em cada plano."
          footnote={null}
          origin={`Produto:${produto.slug}`}
        />

        {produto.faq.length > 0 && (
          <Section>
            <Container>
              <h2 className="mb-8 text-center text-3xl font-bold text-navy-900 sm:text-4xl">
                Perguntas frequentes
              </h2>
              <dl className="mx-auto max-w-3xl space-y-6">
                {produto.faq.map((item) => (
                  <div key={item.question}>
                    <dt className="font-semibold text-navy-900">
                      {item.question}
                    </dt>
                    <dd className="mt-1 text-navy-800/80">{item.answer}</dd>
                  </div>
                ))}
              </dl>
            </Container>
          </Section>
        )}

        {faqSchema && (
          <script
            type="application/ld+json"
            dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema) }}
          />
        )}
      </main>
      <Footer />
      <WhatsAppFloat />
    </>
  );
}
