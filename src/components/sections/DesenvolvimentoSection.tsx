"use client";

import { useState } from "react";
import { Container } from "../../components/ui/Container";
import { Section } from "../../components/ui/Section";
import { Card, CardContent, CardHeader } from "../../components/ui/Card";
import { Button } from "../../components/ui/Button";
import { Badge } from "../../components/ui/Badge";
import { TechIcons } from "../../components/shared/TechIcons";
import { services } from "../../content/services";
import {
  Check,
  Target,
  Sparkles,
  ChevronDown,
  ChevronUp,
  Code2,
  Star,
  TrendingUp,
  MapPin,
  ArrowRight,
} from "lucide-react";
import Link from "next/link";

export function DesenvolvimentoSection() {
  const [expandedCards, setExpandedCards] = useState<Set<string>>(new Set());

  const toggleExpanded = (serviceSlug: string) => {
    setExpandedCards((prev) => {
      const newSet = new Set(prev);
      if (newSet.has(serviceSlug)) {
        newSet.delete(serviceSlug);
      } else {
        newSet.add(serviceSlug);
      }
      return newSet;
    });
  };

  const isPopular = (slug: string) =>
    slug === "site-wordpress" || slug === "site-nextjs";
  const isRecommended = (slug: string) => slug === "site-nextjs";
  const isNew = (slug: string) => slug === "autoridade-local-360";

  return (
    <Section className="!bg-transparent dark:!bg-transparent">
      <Container>
        <div className="mb-20 pt-20 text-center">
          <div className="mb-8 inline-flex h-16 w-16 items-center justify-center rounded-2xl bg-navy-100 dark:bg-navy-900">
            <Code2 className="h-8 w-8 text-navy-600 dark:text-navy-400" />
          </div>
          <h2 className="mb-6 text-3xl font-bold text-zinc-900 dark:text-white sm:text-4xl">
            Desenvolvimento — Criação de Sites
          </h2>
          <p className="mx-auto mb-8 max-w-3xl text-xl leading-relaxed text-zinc-600 dark:text-zinc-400">
            Soluções completas para presença digital com foco em conversão e
            performance.
          </p>
        </div>

        <div className="mb-12 grid gap-8 md:grid-cols-3">
          {services.desenvolvimento.map((service) => (
            <Card
              key={service.slug}
              hover
              className={`group relative flex h-full flex-col ${
                isRecommended(service.slug)
                  ? "border-2 border-navy-500 shadow-xl shadow-navy-500/20 dark:border-navy-400"
                  : ""
              }`}
            >
              <div className="absolute right-4 top-4 z-10 flex flex-col gap-2">
                {isNew(service.slug) && (
                  <Badge className="bg-gradient-to-r from-cyan-500 to-cyan-600 px-3 py-1 text-xs text-white">
                    <Sparkles className="mr-1 inline h-3 w-3" />
                    Novo
                  </Badge>
                )}
                {isRecommended(service.slug) && !isNew(service.slug) && (
                  <Badge className="bg-gradient-to-r from-navy-500 to-cyan-500 px-3 py-1 text-xs text-white">
                    <Star className="mr-1 inline h-3 w-3" />
                    Recomendado
                  </Badge>
                )}
                {isPopular(service.slug) &&
                  !isRecommended(service.slug) &&
                  !isNew(service.slug) && (
                    <Badge className="bg-gradient-to-r from-orange-500 to-orange-400 px-3 py-1 text-xs text-white">
                      <TrendingUp className="mr-1 inline h-3 w-3" />
                      Popular
                    </Badge>
                  )}
              </div>

              <CardHeader className="relative pb-4 text-center">
                {service.slug === "autoridade-local-360" ? (
                  <div className="absolute -top-4 left-1/2 z-10 -translate-x-1/2 transform">
                    <div className="flex items-center justify-center gap-2">
                      <MapPin className="h-6 w-6 text-navy-600 dark:text-navy-400" />
                      <Target className="h-6 w-6 text-cyan-600 dark:text-cyan-400" />
                    </div>
                  </div>
                ) : service.tecnologias ? (
                  <div className="absolute -top-4 left-1/2 z-10 -translate-x-1/2 transform">
                    <TechIcons technologies={service.tecnologias} />
                  </div>
                ) : null}
                <h3 className="mb-2 text-xl font-bold text-zinc-900 dark:text-white">
                  {service.titulo}
                </h3>
                <p className="text-sm text-zinc-600 dark:text-zinc-400">
                  {service.descricao}
                </p>
              </CardHeader>

              <CardContent className="flex flex-grow flex-col pt-0">
                <div className="mb-6 flex-grow">
                  <ul className="space-y-3">
                    {service.features.slice(0, 5).map((feature, index) => (
                      <li key={index} className="flex items-start space-x-3">
                        <Check className="mt-0.5 h-5 w-5 flex-shrink-0 text-cyan-500" />
                        <span className="text-sm text-zinc-600 dark:text-zinc-400">
                          {feature}
                        </span>
                      </li>
                    ))}

                    {service.features.length > 5 && (
                      <>
                        {expandedCards.has(service.slug) &&
                          service.features.slice(5).map((feature, index) => (
                            <li
                              key={index + 5}
                              className="flex items-start space-x-3"
                            >
                              <Check className="mt-0.5 h-5 w-5 flex-shrink-0 text-cyan-500" />
                              <span className="text-sm text-zinc-600 dark:text-zinc-400">
                                {feature}
                              </span>
                            </li>
                          ))}

                        <button
                          type="button"
                          onClick={() => toggleExpanded(service.slug)}
                          className="flex items-center space-x-2 text-sm text-navy-600 transition-colors hover:text-navy-700 dark:text-navy-400 dark:hover:text-navy-300"
                        >
                          <span>
                            {expandedCards.has(service.slug)
                              ? "Ver menos"
                              : `Ver mais ${service.features.length - 5} itens`}
                          </span>
                          {expandedCards.has(service.slug) ? (
                            <ChevronUp className="h-4 w-4" />
                          ) : (
                            <ChevronDown className="h-4 w-4" />
                          )}
                        </button>
                      </>
                    )}
                  </ul>
                </div>

                <div className="mt-auto">
                  <Button
                    variant="primary"
                    className="group/btn w-full bg-gradient-to-r from-navy-600 to-cyan-600 shadow-lg transition-all duration-300 hover:from-navy-700 hover:to-cyan-700 hover:shadow-xl"
                    asChild
                  >
                    <Link href="/#contato">
                      Solicitar proposta
                      <ArrowRight className="ml-2 h-4 w-4 transition-transform duration-300 group-hover/btn:translate-x-1" />
                    </Link>
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      </Container>
    </Section>
  );
}
