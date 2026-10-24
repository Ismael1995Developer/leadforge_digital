"use client";

import { useState } from "react";
import { Container } from "@frontend/components/ui/Container";
import { Section } from "@frontend/components/ui/Section";
import { Card, CardContent, CardHeader } from "@frontend/components/ui/Card";
import { LeadCtaButton } from "../shared/LeadCtaButton";
import { Badge } from "@frontend/components/ui/Badge";
import { TechIcons } from "../shared/TechIcons";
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
  const hasCornerBadge = (slug: string) => isNew(slug) || isPopular(slug);

  return (
    <Section background="muted">
      <Container>
        <div className="mb-12 text-center">
          <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-orange-400/40 bg-orange-400/10 px-4 py-2">
            <Code2 className="h-4 w-4 text-orange-800" />
            <span className="text-sm font-semibold text-orange-800">
              Desenvolvimento Web
            </span>
          </div>
          <h2 className="mb-4 text-3xl font-bold text-navy-950 sm:text-4xl">
            Criação de Sites e Sistemas
          </h2>
          <p className="mx-auto max-w-3xl text-xl leading-relaxed text-slate-600">
            Soluções completas para presença digital com foco em conversão e
            performance.
          </p>
        </div>

        <div className="mb-12 grid gap-8 md:grid-cols-2 xl:grid-cols-3">
          {services.desenvolvimento.map((service) => (
            <Card
              key={service.slug}
              hover
              className={`group relative flex h-full flex-col transition-all duration-300 ${
                isRecommended(service.slug)
                  ? "border-2 border-cyan-500 shadow-xl shadow-cyan-500/10 hover:shadow-cyan-500/20"
                  : "border border-slate-200 bg-white hover:border-navy-300 hover:shadow-md"
              }`}
            >
              {/* Novo / Recomendado / Popular: canto superior direito,
                  flutuando acima da borda do card para nunca sobrepor o
                  título, mesmo em títulos longos. */}
              {hasCornerBadge(service.slug) && (
                <div className="absolute -top-3 right-4 z-10">
                  {isNew(service.slug) ? (
                    <Badge className="bg-gradient-to-r from-cyan-500 to-cyan-600 px-3 py-1 text-xs text-white">
                      <Sparkles className="mr-1 inline h-3 w-3" />
                      Novo
                    </Badge>
                  ) : isRecommended(service.slug) ? (
                    <Badge className="bg-gradient-to-r from-cyan-500 to-navy-500 px-3 py-1 text-xs text-white">
                      <Star className="mr-1 inline h-3 w-3" />
                      Recomendado
                    </Badge>
                  ) : (
                    <Badge className="bg-gradient-to-r from-orange-500 to-orange-400 px-3 py-1 text-xs text-white">
                      <TrendingUp className="mr-1 inline h-3 w-3" />
                      Popular
                    </Badge>
                  )}
                </div>
              )}

              <CardHeader className="relative pb-4 text-center">
                {/* Ícones à esquerda em todos os cards: o canto direito é do
                    selo, e centralizados colidem com ele nos cards estreitos. */}
                {service.slug === "autoridade-local-360" ? (
                  <div className="absolute -top-4 left-4 z-10">
                    <div className="flex items-center justify-center gap-2">
                      <MapPin className="h-6 w-6 text-orange-500" />
                      <Target className="h-6 w-6 text-cyan-500" />
                    </div>
                  </div>
                ) : service.tecnologias ? (
                  <div className="absolute -top-4 left-4 z-10">
                    <TechIcons technologies={service.tecnologias} />
                  </div>
                ) : null}
                <h3 className="mb-2 text-xl font-bold text-navy-950">
                  {service.titulo}
                </h3>
                <p className="text-sm text-slate-600">{service.descricao}</p>
              </CardHeader>

              <CardContent className="flex flex-grow flex-col pt-0">
                <div className="mb-6 flex-grow">
                  <ul className="space-y-3">
                    {service.features.slice(0, 5).map((feature, index) => (
                      <li key={index} className="flex items-start space-x-3">
                        <Check className="mt-0.5 h-5 w-5 flex-shrink-0 text-cyan-600" />
                        <span className="text-sm text-slate-700">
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
                              <Check className="mt-0.5 h-5 w-5 flex-shrink-0 text-cyan-600" />
                              <span className="text-sm text-slate-700">
                                {feature}
                              </span>
                            </li>
                          ))}

                        {/* O botão precisa vir dentro de um <li>: <ul> só aceita
                            <li> como filho direto, e o leitor de tela ignorava
                            este controle na contagem de itens da lista. */}
                        <li>
                          <button
                            type="button"
                            onClick={() => toggleExpanded(service.slug)}
                            aria-expanded={expandedCards.has(service.slug)}
                            className="flex items-center space-x-2 text-sm text-cyan-700 transition-colors hover:text-cyan-800"
                          >
                            <span>
                              {expandedCards.has(service.slug)
                                ? "Ver menos"
                                : `Ver mais ${service.features.length - 5} itens`}
                            </span>
                            {expandedCards.has(service.slug) ? (
                              <ChevronUp
                                className="h-4 w-4"
                                aria-hidden="true"
                              />
                            ) : (
                              <ChevronDown
                                className="h-4 w-4"
                                aria-hidden="true"
                              />
                            )}
                          </button>
                        </li>
                      </>
                    )}
                  </ul>
                </div>

                <div className="mt-auto">
                  <LeadCtaButton
                    origin={`DesenvolvimentoSection:${service.titulo ?? service.slug}`}
                    className="group/btn inline-flex w-full items-center justify-center rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-4 py-2 text-sm font-semibold text-white shadow-lg transition-all duration-300 hover:shadow-xl"
                  >
                    Solicitar proposta
                    <ArrowRight className="ml-2 h-4 w-4 transition-transform duration-300 group-hover/btn:translate-x-1" />
                  </LeadCtaButton>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      </Container>
    </Section>
  );
}
