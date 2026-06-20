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
  pricingConfig,
  calculateSavings,
} from "../../features/pricing/dynamicPricing";
import {
  Check,
  Target,
  Sparkles,
  ChevronDown,
  ChevronUp,
  Code2,
  Heart,
  Star,
  TrendingUp,
  MapPin,
} from "lucide-react";
import Link from "next/link";

export function DesenvolvimentoSection() {
  const [expandedCards, setExpandedCards] = useState<Set<string>>(new Set());
  const [globalPaymentType, setGlobalPaymentType] = useState<
    "monthly" | "annual"
  >("monthly");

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

  const extractPrice = (priceString: string): string => {
    const cleaned = priceString.replace(/[^\d,.]/g, "");
    if (cleaned.includes(",")) {
      return cleaned.replace(/\./g, "").replace(",", ".");
    }
    return cleaned.replace(/\./g, "");
  };

  const formatPrice = (price: number): string => {
    return new Intl.NumberFormat("pt-BR", {
      style: "currency",
      currency: "BRL",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(price);
  };

  const isPopular = (slug: string) =>
    slug === "site-wordpress" || slug === "site-nextjs";
  const isRecommended = (slug: string) => slug === "site-nextjs";
  const isNew = (slug: string) => slug === "autoridade-local-360";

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
          <p className="text-xl text-zinc-600 dark:text-zinc-400 max-w-3xl mx-auto leading-relaxed mb-8">
            Soluções completas para presença digital com foco em conversão e
            performance
          </p>

          <div className="flex items-center justify-center gap-4 mb-8">
            <span className="text-sm font-medium text-zinc-600 dark:text-zinc-400">
              Forma de Pagamento:
            </span>
            <div className="inline-flex items-center gap-2 p-1 bg-zinc-100 dark:bg-zinc-800 rounded-lg">
              <button
                onClick={() => setGlobalPaymentType("monthly")}
                className={`px-6 py-2 rounded-md font-semibold text-sm transition-all ${
                  globalPaymentType === "monthly"
                    ? "bg-indigo-600 text-white shadow-md"
                    : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200"
                }`}
              >
                Mensal
              </button>
              <button
                onClick={() => setGlobalPaymentType("annual")}
                className={`px-6 py-2 rounded-md font-semibold text-sm transition-all relative ${
                  globalPaymentType === "annual"
                    ? "bg-indigo-600 text-white shadow-md"
                    : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200"
                }`}
              >
                Anual
                {globalPaymentType === "annual" && (
                  <span className="ml-2 text-xs bg-emerald-500 text-white px-2 py-0.5 rounded-full">
                    10% OFF
                  </span>
                )}
              </button>
            </div>
          </div>
        </div>

        <div className="grid md:grid-cols-3 gap-8 mb-12">
          {services.desenvolvimento.map((service) => {
            const pricing = pricingConfig[service.slug];
            const isMonthlyRecurring = service.preco.includes("/mês");
            const showPaymentSelector =
              pricing &&
              !isMonthlyRecurring &&
              service.preco !== "Sob consulta";
            const savings = showPaymentSelector
              ? calculateSavings(service.slug)
              : { amount: 0, percentage: 0 };

            let displayPrice = "";
            let originalPrice = "";
            let priceValue = 0;
            let installmentInfo = "";

            if (showPaymentSelector) {
              if (globalPaymentType === "annual") {
                priceValue = pricing.annualPrice;
                displayPrice = formatPrice(priceValue);
                originalPrice = formatPrice(pricing.monthlyPrice * 12);
                installmentInfo = `Economia de ${formatPrice(
                  savings.amount,
                )} (${savings.percentage}% OFF)`;
              } else {
                priceValue = pricing.monthlyPrice;
                displayPrice = formatPrice(priceValue);
                installmentInfo = "12x sem juros";
              }
            } else if (service.precoParcelado) {
              if (globalPaymentType === "annual") {
                const basePrice = parseFloat(extractPrice(service.preco));
                const annualPrice = basePrice * 0.9;
                priceValue = annualPrice;
                displayPrice = formatPrice(annualPrice);
                originalPrice = service.preco;
                installmentInfo = `Economia de ${formatPrice(
                  basePrice - annualPrice,
                )} (10% OFF)`;
              } else {
                displayPrice = service.precoParcelado;
                const parcelValue = service.precoParcelado
                  .replace("12x de ", "")
                  .replace("R$ ", "")
                  .replace(",", ".");
                priceValue = parseFloat(extractPrice(parcelValue)) * 12;
                if (service.slug === "autoridade-local-360") {
                  installmentInfo = "12x no cartão de crédito (com juros)";
                } else {
                  installmentInfo = "12x sem juros";
                }
              }
            } else {
              displayPrice = service.preco;
              priceValue = parseFloat(extractPrice(service.preco));
            }

            return (
              <Card
                key={service.slug}
                hover
                className={`relative flex flex-col h-full group ${
                  isRecommended(service.slug)
                    ? "border-2 border-indigo-500 dark:border-indigo-400 shadow-xl shadow-indigo-500/20"
                    : ""
                }`}
              >
                <div className="absolute top-4 right-4 z-10 flex flex-col gap-2">
                  {isNew(service.slug) && (
                    <Badge className="bg-gradient-to-r from-emerald-500 to-teal-500 text-white text-xs px-3 py-1">
                      <Sparkles className="h-3 w-3 mr-1 inline" />
                      Novo
                    </Badge>
                  )}
                  {isRecommended(service.slug) && !isNew(service.slug) && (
                    <Badge className="bg-gradient-to-r from-indigo-500 to-purple-500 text-white text-xs px-3 py-1">
                      <Star className="h-3 w-3 mr-1 inline" />
                      Recomendado
                    </Badge>
                  )}
                  {isPopular(service.slug) &&
                    !isRecommended(service.slug) &&
                    !isNew(service.slug) && (
                      <Badge className="bg-gradient-to-r from-orange-500 to-amber-500 text-white text-xs px-3 py-1">
                        <TrendingUp className="h-3 w-3 mr-1 inline" />
                        Popular
                      </Badge>
                    )}
                </div>

                <CardHeader className="text-center pb-4 relative">
                  {service.slug === "autoridade-local-360" ? (
                    <div className="absolute -top-4 left-1/2 transform -translate-x-1/2 z-10">
                      <div className="flex items-center justify-center gap-2">
                        <MapPin className="h-6 w-6 text-indigo-600 dark:text-indigo-400" />
                        <Target className="h-6 w-6 text-purple-600 dark:text-purple-400" />
                      </div>
                    </div>
                  ) : service.tecnologias ? (
                    <div className="absolute -top-4 left-1/2 transform -translate-x-1/2 z-10">
                      <TechIcons technologies={service.tecnologias} />
                    </div>
                  ) : null}
                  <h3 className="text-xl font-bold text-zinc-900 dark:text-white mb-2">
                    {service.titulo}
                  </h3>
                  <p className="text-zinc-600 dark:text-zinc-400 text-sm mb-4">
                    {service.descricao}
                  </p>

                  <div className="text-center mb-3">
                    {showPaymentSelector ||
                    (service.precoParcelado &&
                      globalPaymentType === "annual") ? (
                      <>
                        {globalPaymentType === "annual" && originalPrice && (
                          <div className="text-sm text-zinc-500 dark:text-zinc-400 line-through mb-1">
                            {originalPrice}
                          </div>
                        )}
                        <div className="text-3xl font-bold text-indigo-600 dark:text-indigo-400 mb-1">
                          {displayPrice}
                        </div>
                        {globalPaymentType === "annual" ? (
                          <div className="text-sm font-semibold text-emerald-600 dark:text-emerald-400 mb-1">
                            {installmentInfo}
                          </div>
                        ) : (
                          <div className="text-sm text-zinc-600 dark:text-zinc-400 mb-1">
                            {installmentInfo}
                          </div>
                        )}
                        {globalPaymentType === "monthly" &&
                          service.precoParcelado && (
                            <div className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                              ou {service.preco} à vista
                              {service.slug === "autoridade-local-360" && (
                                <span className="block mt-1 text-zinc-400 dark:text-zinc-500">
                                  (PIX, Boleto ou Cartão)
                                </span>
                              )}
                            </div>
                          )}
                      </>
                    ) : (
                      <>
                        {service.precoOriginal &&
                          service.precoOriginal !== service.preco && (
                            <div className="text-sm text-zinc-500 dark:text-zinc-400 line-through mb-1">
                              {service.precoOriginal}
                            </div>
                          )}
                        <div className="text-2xl font-bold text-indigo-600 dark:text-indigo-400 mb-1">
                          {service.preco}
                        </div>
                        {service.condicaoPagamento && (
                          <div className="text-sm text-zinc-600 dark:text-zinc-400 mb-2">
                            {service.condicaoPagamento}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </CardHeader>

                <CardContent className="pt-0 flex flex-col flex-grow">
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
                              {service.features
                                .slice(5)
                                .map((feature, index) => (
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
                                : `Ver mais ${
                                    service.features.length - 5
                                  } itens`}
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
                    {service.slug === "autoridade-local-360" ? (
                      <Button
                        variant="primary"
                        className="w-full bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700 shadow-lg hover:shadow-xl transition-all duration-300"
                        asChild
                      >
                        <Link href="/servicos-dev/autoridade-local-360">
                          <Sparkles className="h-4 w-4 mr-2" />
                          Ver Detalhes
                        </Link>
                      </Button>
                    ) : service.preco !== "Sob consulta" ? (
                      <>
                        {isMonthlyRecurring ? (
                          <Button
                            variant="primary"
                            className="w-full bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700 shadow-lg hover:shadow-xl transition-all duration-300"
                            asChild
                          >
                            <Link
                              href={`/servicos-dev/checkout?item=${
                                service.slug
                              }&name=${encodeURIComponent(
                                service.titulo,
                              )}&description=${encodeURIComponent(
                                service.descricao,
                              )}&price=${extractPrice(service.preco)}&type=${
                                service.slug === "hospedagem-vps"
                                  ? "hosting"
                                  : "maintenance"
                              }&period=mensal`}
                            >
                              <Sparkles className="h-4 w-4 mr-2" />
                              {service.cta || "Contratar"}
                            </Link>
                          </Button>
                        ) : (
                          <Button
                            variant="primary"
                            className="w-full bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700 shadow-lg hover:shadow-xl transition-all duration-300 group/btn"
                            asChild
                          >
                            <Link
                              href={`/servicos-dev/checkout?item=${
                                service.slug
                              }&name=${encodeURIComponent(
                                service.titulo,
                              )}&description=${encodeURIComponent(
                                service.descricao,
                              )}&price=${priceValue}&type=service&paymentType=${
                                globalPaymentType === "annual"
                                  ? "anual"
                                  : "parcelado"
                              }&installments=${
                                globalPaymentType === "annual" ? "1" : "12"
                              }`}
                            >
                              <Sparkles className="h-4 w-4 mr-2 group-hover/btn:rotate-12 transition-transform duration-300" />
                              {globalPaymentType === "annual"
                                ? "Contratar Anual"
                                : "Contratar Agora"}
                            </Link>
                          </Button>
                        )}
                      </>
                    ) : (
                      <Button
                        variant="primary"
                        className="w-full bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700 shadow-lg hover:shadow-xl transition-all duration-300"
                        asChild
                      >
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
            );
          })}
        </div>
      </Container>
    </Section>
  );
}
