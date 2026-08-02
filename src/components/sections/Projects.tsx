"use client";

import { useState } from "react";
import { Container } from "../ui/Container";
import { Section } from "../ui/Section";
import { Card, CardContent, CardHeader } from "../ui/Card";
import { Button } from "../ui/Button";
import { LeadCtaButton } from "../shared/LeadCtaButton";
import { projects } from "../../content/projects";
import {
  ExternalLink,
  TrendingUp,
  ArrowRight,
  Globe,
  Clock,
} from "lucide-react";

function ProjectImage({
  imagem,
  demo,
  titulo,
  emDesenvolvimento,
}: {
  imagem?: string;
  demo?: string;
  titulo: string;
  emDesenvolvimento?: boolean;
}) {
  const [errored, setErrored] = useState(false);

  if (emDesenvolvimento) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3">
        <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-orange-500/20 to-cyan-500/20 ring-1 ring-white/10">
          <Clock className="h-8 w-8 text-orange-400" />
        </div>
        <span className="px-4 text-center text-sm font-semibold text-white/60">
          Em desenvolvimento
        </span>
      </div>
    );
  }

  const src = imagem
    ? imagem
    : demo
      ? `https://api.microlink.io/?url=${encodeURIComponent(demo)}&screenshot=true&meta=false&embed=screenshot.url`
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

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={titulo}
      className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
      loading="lazy"
      onError={() => setErrored(true)}
    />
  );
}

export function Projects() {
  return (
    <Section id="cases" background="muted" className="pt-32">
      <Container>
        <div className="mb-20 text-center">
          <h2 className="mb-6 text-3xl font-bold text-zinc-900 dark:text-white sm:text-4xl">
            Cases que geram resultado
          </h2>
          <p className="mx-auto max-w-3xl text-xl leading-relaxed text-zinc-600 dark:text-zinc-400">
            Negócios reais que ganharam presença, organização e clientes com
            sites, campanhas e automação.
          </p>
        </div>

        <div className="grid gap-10 md:grid-cols-2 lg:grid-cols-3">
          {projects.map((project) => {
            const emDesenvolvimento = project.status === "em-desenvolvimento";
            return (
              <Card
                key={project.slug}
                hover
                className={`group flex h-full flex-col overflow-hidden ${
                  emDesenvolvimento ? "opacity-80" : ""
                }`}
              >
                <CardHeader className="pb-4">
                  <div className="relative mb-4 flex aspect-video items-center justify-center overflow-hidden rounded-lg bg-gradient-to-br from-navy-600 to-cyan-600">
                    <ProjectImage
                      imagem={project.imagem}
                      demo={project.demo}
                      titulo={project.titulo}
                      emDesenvolvimento={emDesenvolvimento}
                    />
                    {emDesenvolvimento && (
                      <div className="absolute left-2 top-2 flex items-center gap-1 rounded-full bg-orange-500/90 px-2 py-1 text-xs font-semibold text-white backdrop-blur-sm">
                        <Clock className="h-3 w-3" />
                        Em breve
                      </div>
                    )}
                  </div>
                  <h3 className="mb-2 text-xl font-bold text-zinc-900 dark:text-white">
                    {project.titulo}
                  </h3>
                  <p className="flex-grow text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
                    {project.resumo}
                  </p>
                </CardHeader>
                <CardContent className="flex flex-grow flex-col pt-0">
                  {project.resultado && (
                    <div className="mb-4 flex items-center gap-2 rounded-lg bg-cyan-50 p-3 text-sm font-semibold text-cyan-900 dark:bg-cyan-900/20 dark:text-cyan-100">
                      <TrendingUp className="h-4 w-4 flex-shrink-0" />
                      <span>{project.resultado}</span>
                    </div>
                  )}
                  {project.stack?.length > 0 && (
                    <p className="mb-4 text-xs text-zinc-600 dark:text-zinc-300">
                      {project.stack.slice(0, 4).join(" · ")}
                    </p>
                  )}
                  <div className="mt-auto flex flex-wrap gap-2">
                    {!emDesenvolvimento && (
                      <LeadCtaButton
                        origin={`Projects:${project.titulo ?? project.slug ?? "projeto"}`}
                        className="inline-flex items-center justify-center rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:scale-[1.03] transition-transform"
                      >
                        Quero algo parecido
                        <ArrowRight className="ml-2 h-4 w-4" />
                      </LeadCtaButton>
                    )}
                    {emDesenvolvimento && (
                      <LeadCtaButton
                        origin={`Projects:${project.titulo ?? project.slug ?? "projeto"} (dev)`}
                        className="inline-flex items-center justify-center rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:scale-[1.03] transition-transform"
                      >
                        Solicitar projeto similar
                        <ArrowRight className="ml-2 h-4 w-4" />
                      </LeadCtaButton>
                    )}
                    {project.demo && (
                      <Button variant="outline" size="sm" asChild>
                        <a
                          href={project.demo}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <ExternalLink className="mr-2 h-4 w-4" />
                          Ver site
                        </a>
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </Container>
    </Section>
  );
}
