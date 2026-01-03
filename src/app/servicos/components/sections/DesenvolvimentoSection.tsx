"use client";

import { useState } from "react";
import { Container } from "@/components/ui/Container";
import { Section } from "@/components/ui/Section";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { TechIcons } from "@/components/shared/TechIcons";
import { services } from "@/content/services";
import {
  Check,
  Target,
  Sparkles,
  ChevronDown,
  ChevronUp,
  Code2,
  Heart,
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

  // Função para extrair valor numérico do preço
  const extractPrice = (priceString: string): string => {
    // Remove tudo exceto dígitos, pontos e vírgulas
    const cleaned = priceString.replace(/[^\d,.]/g, "");

    // Se tem vírgula, assumir que é formato brasileiro (1.299,00)
    if (cleaned.includes(",")) {
      // Remover pontos (separadores de milhar) e substituir vírgula por ponto
      return cleaned.replace(/\./g, "").replace(",", ".");
    }

    // Se não tem vírgula, pode ser formato americano (1299.00) ou apenas números
    return cleaned.replace(/\./g, "");
  };

  return (
    <Section className="!bg-transparent dark:!bg-transparent">
      <Container>
        <div className="text-center mb-20 pt-20">
          <div className="inline-flex items-center justify-center w-16 h-16 bg-indigo-100 dark:bg-indigo-900 rounded-2xl mb-8 relative">
            <Code2 className="h-8 w-8 text-indigo-600 dark:text-indigo-400" />
            <Heart className="h-3 w-3 text-red-500 absolute -top-1 -right-1 animate-pulse" />
          </div>
          <h2 className="text-3xl sm:text-4xl font-bold text-zinc-900 dark:text-white mb-6">
            Desenvolvimento — Criação de Sites
          </h2>
          <p className="text-xl text-zinc-600 dark:text-zinc-400 max-w-3xl mx-auto leading-relaxed">
            Soluções completas para presença digital com foco em conversão e
            performance
          </p>
        </div>

        <div className="grid md:grid-cols-3 gap-10 mb-12">
          {services.desenvolvimento.map((service) => (
            <Card
              key={service.slug}
              hover
              className="relative flex flex-col h-full"
            >
              <CardHeader className="text-center pb-4 relative">
                {/* Ícones das tecnologias posicionados acima do título */}
                {service.tecnologias && (
                  <div className="absolute -top-4 left-1/2 transform -translate-x-1/2 z-10">
                    <TechIcons technologies={service.tecnologias} />
                  </div>
                )}
                <h3 className="text-xl font-bold text-zinc-900 dark:text-white mb-2">
                  {service.titulo}
                </h3>
                <p className="text-zinc-600 dark:text-zinc-400 text-sm mb-4">
                  {service.descricao}
                </p>

                {/* Preço com promoção */}
                <div className="text-center mb-3">
                  {service.precoOriginal &&
                    service.precoOriginal !== service.preco && (
                      <div className="text-sm text-zinc-500 dark:text-zinc-400 line-through mb-1">
                        {service.precoOriginal}
                      </div>
                    )}
                  {service.precoParcelado ? (
                    <div className="text-2xl font-bold text-indigo-600 dark:text-indigo-400 mb-1">
                      {service.precoParcelado}
                    </div>
                  ) : (
                    <div className="text-2xl font-bold text-indigo-600 dark:text-indigo-400 mb-1">
                      {service.preco}
                    </div>
                  )}
                  {service.condicaoPagamento && (
                    <div className="text-sm text-zinc-600 dark:text-zinc-400 mb-2">
                      {service.condicaoPagamento}
                    </div>
                  )}
                  {service.precoParcelado && (
                    <div className="text-sm text-zinc-500 dark:text-zinc-400">
                      Valor à vista: {service.preco}
                    </div>
                  )}
                </div>
              </CardHeader>

              <CardContent className="pt-0 flex flex-col flex-grow">
                {/* Features com expansão */}
                <div className="mb-6 flex-grow">
                  <ul className="space-y-3">
                    {service.features.slice(0, 5).map((feature, index) => (
                      <li key={index} className="flex items-start space-x-3">
                        <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                        <span className="text-sm text-zinc-600 dark:text-zinc-400">
                          {feature}
                        </span>
                      </li>
                    ))}

                    {service.features.length > 5 && (
                      <>
                        {expandedCards.has(service.slug) && (
                          <>
                            {service.features.slice(5).map((feature, index) => (
                              <li
                                key={index + 5}
                                className="flex items-start space-x-3"
                              >
                                <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                                <span className="text-sm text-zinc-600 dark:text-zinc-400">
                                  {feature}
                                </span>
                              </li>
                            ))}
                          </>
                        )}

                        <button
                          onClick={() => toggleExpanded(service.slug)}
                          className="flex items-center space-x-2 text-sm text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300 transition-colors"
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

                <div className="mt-auto space-y-2">
                  {service.preco !== "Sob consulta" ? (
                    <>
                      {/* Serviços mensais recorrentes (hospedagem, manutenção) */}
                      {service.preco.includes("/mês") ? (
                        <Button variant="primary" className="w-full" asChild>
                          <Link
                            href={`/servicos/checkout?item=${service.slug}&name=${encodeURIComponent(service.titulo)}&description=${encodeURIComponent(service.descricao)}&price=${extractPrice(service.preco)}&type=${service.slug === "hospedagem-vps" ? "hosting" : "maintenance"}&period=mensal`}
                          >
                            <Sparkles className="h-4 w-4 mr-2" />
                            {service.cta || "Contratar"}
                          </Link>
                        </Button>
                      ) : (
                        <>
                          {/* Serviços únicos com opção parcelado/à vista */}
                          {service.precoParcelado && (
                            <Button
                              variant="primary"
                              className="w-full"
                              asChild
                            >
                              <Link
                                href={`/servicos/checkout?item=${service.slug}&name=${encodeURIComponent(service.titulo)}&description=${encodeURIComponent(service.descricao)}&price=${service.precoOriginal ? extractPrice(service.precoOriginal) : extractPrice(service.preco)}&type=service&paymentType=parcelado&installments=12`}
                              >
                                <Sparkles className="h-4 w-4 mr-2" />
                                {service.precoParcelado}
                              </Link>
                            </Button>
                          )}
                          <Button variant="outline" className="w-full" asChild>
                            <Link
                              href={`/servicos/checkout?item=${service.slug}&name=${encodeURIComponent(service.titulo)}&description=${encodeURIComponent(service.descricao)}&price=${extractPrice(service.preco)}&type=service&paymentType=avista`}
                            >
                              <Sparkles className="h-4 w-4 mr-2" />
                              {service.preco}
                            </Link>
                          </Button>
                        </>
                      )}
                    </>
                  ) : (
                    <Button variant="primary" className="w-full" asChild>
                      <a
                        href={`https://wa.me/555499961487?text=Olá! Gostaria de saber mais sobre o ${service.titulo} - ${service.descricao}`}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <Sparkles className="h-4 w-4 mr-2" />
                        Solicitar Orçamento
                      </a>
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

export function PersonalizedProjectSection() {
  return (
    <Section className="!bg-transparent dark:!bg-transparent pb-16 pt-20">
      <Container>
        <div className="max-w-5xl mx-auto">
          <Card className="relative overflow-hidden border-2 border-dashed border-indigo-400/50 dark:border-indigo-500/50 bg-gradient-to-br from-indigo-50 via-purple-50 to-blue-50 dark:from-indigo-950/50 dark:via-purple-950/50 dark:to-blue-950/50 hover:border-indigo-500 dark:hover:border-indigo-400 hover:shadow-2xl hover:shadow-indigo-500/20 transition-all duration-500 group">
            {/* Background gradient effect */}
            <div className="absolute inset-0 bg-gradient-to-br from-indigo-500/10 via-purple-500/10 to-blue-500/10 opacity-0 group-hover:opacity-100 transition-opacity duration-500" />

            <CardContent className="relative text-center py-16 px-8">
              <div className="flex flex-col items-center space-y-8">
                {/* Icon with animation */}
                <div className="relative">
                  <div className="absolute inset-0 bg-gradient-to-r from-indigo-500 to-purple-600 rounded-3xl blur-xl opacity-50 group-hover:opacity-75 transition-opacity duration-500 animate-pulse" />
                  <div className="relative w-24 h-24 bg-gradient-to-br from-indigo-500 via-purple-600 to-blue-600 rounded-3xl flex items-center justify-center shadow-2xl transform group-hover:scale-110 group-hover:rotate-3 transition-all duration-500">
                    <Target className="h-12 w-12 text-white drop-shadow-lg" />
                  </div>
                </div>

                {/* Title and Description */}
                <div className="space-y-4">
                  <h3 className="text-4xl sm:text-5xl font-extrabold bg-gradient-to-r from-indigo-600 via-purple-600 to-blue-600 bg-clip-text text-transparent">
                    Projeto Personalizado
                  </h3>
                  <p className="text-xl text-zinc-700 dark:text-zinc-300 max-w-3xl mx-auto leading-relaxed">
                    Precisa de algo específico? Crie seu projeto do zero com
                    funcionalidades personalizadas, design único e integrações
                    avançadas.
                  </p>
                </div>

                {/* Features Grid */}
                <div className="grid md:grid-cols-3 gap-6 w-full max-w-3xl">
                  <div className="group/feature relative text-center p-6 bg-white/70 dark:bg-zinc-800/70 backdrop-blur-sm rounded-2xl border border-indigo-200/50 dark:border-indigo-700/50 hover:bg-white dark:hover:bg-zinc-800 hover:border-indigo-400 dark:hover:border-indigo-500 hover:shadow-lg hover:shadow-indigo-500/20 hover:-translate-y-1 transition-all duration-300">
                    <div className="text-4xl font-extrabold bg-gradient-to-r from-indigo-600 to-purple-600 bg-clip-text text-transparent mb-2">
                      100%
                    </div>
                    <div className="text-base font-semibold text-zinc-700 dark:text-zinc-300">
                      Personalizado
                    </div>
                  </div>
                  <div className="group/feature relative text-center p-6 bg-white/70 dark:bg-zinc-800/70 backdrop-blur-sm rounded-2xl border border-indigo-200/50 dark:border-indigo-700/50 hover:bg-white dark:hover:bg-zinc-800 hover:border-indigo-400 dark:hover:border-indigo-500 hover:shadow-lg hover:shadow-indigo-500/20 hover:-translate-y-1 transition-all duration-300">
                    <div className="text-4xl font-extrabold bg-gradient-to-r from-purple-600 to-blue-600 bg-clip-text text-transparent mb-2">
                      ∞
                    </div>
                    <div className="text-base font-semibold text-zinc-700 dark:text-zinc-300">
                      Funcionalidades
                    </div>
                  </div>
                  <div className="group/feature relative text-center p-6 bg-white/70 dark:bg-zinc-800/70 backdrop-blur-sm rounded-2xl border border-indigo-200/50 dark:border-indigo-700/50 hover:bg-white dark:hover:bg-zinc-800 hover:border-indigo-400 dark:hover:border-indigo-500 hover:shadow-lg hover:shadow-indigo-500/20 hover:-translate-y-1 transition-all duration-300">
                    <div className="text-4xl font-extrabold bg-gradient-to-r from-blue-600 to-indigo-600 bg-clip-text text-transparent mb-2">
                      24/7
                    </div>
                    <div className="text-base font-semibold text-zinc-700 dark:text-zinc-300">
                      Suporte
                    </div>
                  </div>
                </div>

                {/* CTA Button */}
                <Button
                  variant="gradient"
                  size="lg"
                  className="text-lg px-12 py-6 mt-4 bg-gradient-to-r from-orange-500 via-amber-500 to-orange-600 hover:from-orange-600 hover:via-amber-600 hover:to-orange-700 shadow-xl shadow-orange-500/30 hover:shadow-2xl hover:shadow-orange-500/50 hover:scale-105 transition-all duration-300 group/button"
                  asChild
                >
                  <a
                    href="/servicos/landing-page-personalizada"
                    className="flex items-center"
                  >
                    <Target className="h-6 w-6 mr-2 group-hover/button:rotate-12 transition-transform duration-300" />
                    Personalizar Projeto
                  </a>
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      </Container>
    </Section>
  );
}
