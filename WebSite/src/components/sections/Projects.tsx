"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { Container } from "@frontend/components/ui/Container";
import { Section } from "@frontend/components/ui/Section";
import { Card, CardContent, CardHeader } from "@frontend/components/ui/Card";
import { Button } from "@frontend/components/ui/Button";
import { LeadCtaButton } from "../shared/LeadCtaButton";
import { projects } from "../../content/projects";
import { CASES_AGENCIA_SLUGS } from "../../content/provaSocial";
import {
  DEMO_LANDING_PAGES,
  demoLandingPath,
} from "../../content/demoLandingPages";
import { ExternalLink, ArrowRight, Globe, Eye, Sparkles } from "lucide-react";

type PortfolioCard = {
  key: string;
  titulo: string;
  resumo: string;
  stack: string[];
  imagem?: string;
  /** Site publicado do cliente (abre em nova aba). */
  siteUrl?: string;
  /** Página demonstrativa interna, de empresa fictícia. */
  demonstracao?: { path: string; nicho: string };
};

// `project.resultado` não é exibido: nenhuma métrica tem fonte, período e
// autorização registrados.
const cards: PortfolioCard[] = [
  ...projects
    .filter((p) => (CASES_AGENCIA_SLUGS as readonly string[]).includes(p.slug))
    .map((p) => ({
      key: p.slug,
      titulo: p.titulo,
      resumo: p.resumo,
      stack: p.stack,
      imagem: p.imagem,
      siteUrl: p.demo,
    })),
  ...DEMO_LANDING_PAGES.map((d) => ({
    key: `demo-${d.slug}`,
    titulo: d.empresa,
    resumo: d.resumo,
    stack: d.stack,
    imagem: d.imagem,
    demonstracao: { path: demoLandingPath(d.slug), nicho: d.nicho },
  })),
];

function ProjectImage({
  imagem,
  siteUrl,
  titulo,
}: {
  imagem?: string;
  siteUrl?: string;
  titulo: string;
}) {
  const [errored, setErrored] = useState(false);

  const src = imagem
    ? imagem
    : siteUrl
      ? `https://api.microlink.io/?url=${encodeURIComponent(siteUrl)}&screenshot=true&meta=false&embed=screenshot.url`
      : null;

  if (!src || errored) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-white/60">
        <Globe className="h-10 w-10" />
        <span className="px-4 text-center text-sm font-semibold text-white/80">
          {titulo}
        </span>
      </div>
    );
  }

  if (src.startsWith("/")) {
    return (
      <Image
        src={src}
        alt={titulo}
        fill
        sizes="(min-width: 1024px) 400px, (min-width: 768px) 50vw, 100vw"
        className="object-cover object-top transition-transform duration-500 group-hover:scale-105"
        onError={() => setErrored(true)}
      />
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={titulo}
      className="h-full w-full object-cover object-top transition-transform duration-500 group-hover:scale-105"
      loading="lazy"
      onError={() => setErrored(true)}
    />
  );
}

export function Projects({
  title = "Portfólio e demonstrações",
  showStack = true,
}: {
  title?: string;
  showStack?: boolean;
} = {}) {
  return (
    <Section id="cases" background="muted" className="pt-32">
      <Container>
        <div className="mb-20 text-center">
          <h2 className="mb-6 text-3xl font-bold text-zinc-900 dark:text-white sm:text-4xl">
            {title}
          </h2>
          <p className="mx-auto max-w-3xl text-xl leading-relaxed text-zinc-600 dark:text-zinc-400">
            Conheça trabalhos publicados e landing pages demonstrativas. As
            demonstrações representam empresas fictícias.
          </p>
        </div>

        <div className="grid gap-10 md:grid-cols-2 lg:grid-cols-3">
          {cards.map((card) => (
            <Card
              key={card.key}
              hover
              className="group flex h-full flex-col overflow-hidden"
            >
              <CardHeader className="pb-4">
                <div className="relative mb-4 flex aspect-video items-center justify-center overflow-hidden rounded-lg bg-gradient-to-br from-navy-600 to-cyan-600">
                  <ProjectImage
                    imagem={card.imagem}
                    siteUrl={card.siteUrl}
                    titulo={card.titulo}
                  />
                  {card.demonstracao && (
                    <div className="absolute left-2 top-2 flex items-center gap-1 rounded-full bg-navy-950/85 px-2 py-1 text-xs font-semibold text-white backdrop-blur-sm">
                      <Sparkles className="h-3 w-3 text-orange-400" />
                      Demonstração
                    </div>
                  )}
                </div>
                <h3 className="mb-2 text-xl font-bold text-zinc-900 dark:text-white">
                  {card.titulo}
                </h3>
                {card.demonstracao && (
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-orange-600">
                    Landing page · {card.demonstracao.nicho} · empresa fictícia
                  </p>
                )}
                <p className="flex-grow text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
                  {card.resumo}
                </p>
              </CardHeader>
              <CardContent className="flex flex-grow flex-col pt-0">
                {showStack && card.stack.length > 0 && (
                  <p className="mb-4 text-xs text-zinc-600 dark:text-zinc-300">
                    {card.stack.slice(0, 4).join(" · ")}
                  </p>
                )}
                <div className="mt-auto flex flex-wrap gap-2">
                  <LeadCtaButton
                    origin={`Projects:${card.titulo}`}
                    className="inline-flex items-center justify-center rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:scale-[1.03] transition-transform"
                  >
                    Quero algo parecido
                    <ArrowRight className="ml-2 h-4 w-4" />
                  </LeadCtaButton>
                  {card.siteUrl && (
                    <Button variant="outline" size="sm" asChild>
                      <a
                        href={card.siteUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <ExternalLink className="mr-2 h-4 w-4" />
                        Ver site
                      </a>
                    </Button>
                  )}
                  {card.demonstracao && (
                    <Button variant="outline" size="sm" asChild>
                      <Link href={card.demonstracao.path}>
                        <Eye className="mr-2 h-4 w-4" />
                        Ver página
                      </Link>
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      </Container>
    </Section>
  );
}
