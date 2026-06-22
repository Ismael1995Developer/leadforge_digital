"use client";

import { useState } from "react";
import { Container } from "../../components/ui/Container";
import { Section } from "../../components/ui/Section";
import { Card, CardContent, CardHeader } from "../../components/ui/Card";
import { Button } from "../../components/ui/Button";
import { services } from "../../content/services";
import {
  pricingConfig,
  calculateDynamicPrice,
  formatPrice,
  calculateSavings,
} from "../../features/pricing/dynamicPricing";
import {
  Check,
  Target,
  Sparkles,
  Users,
  BarChart3,
  FileText,
  Megaphone,
  Search,
  ArrowRight,
} from "lucide-react";
import Link from "next/link";

const extractPrice = (priceString: string): string => {
  const cleaned = priceString.replace(/[^\d,.]/g, "");
  if (cleaned.includes(",")) {
    return cleaned.replace(/\./g, "").replace(",", ".");
  }
  return cleaned.replace(/\./g, "");
};

const processSteps = [
  {
    icon: Users,
    title: "Análise de Público-Alvo",
    description:
      "Identificamos seu público ideal através de pesquisas, personas e análise de mercado",
    color: "from-blue-500 to-cyan-500",
  },
  {
    icon: BarChart3,
    title: "Análise de Comportamento",
    description:
      "Monitoramos métricas, padrões de navegação e comportamento do usuário para otimizar conversões",
    color: "from-cyan-500 to-orange-500",
  },
  {
    icon: FileText,
    title: "Formulários de Captura",
    description:
      "Criamos formulários otimizados para captura de leads com alta taxa de conversão",
    color: "from-orange-500 to-red-500",
  },
  {
    icon: Megaphone,
    title: "Campanhas Facebook/Instagram",
    description:
      "Desenvolvemos e gerenciamos campanhas estratégicas no Facebook e Instagram",
    color: "from-navy-500 to-blue-500",
  },
  {
    icon: Search,
    title: "Otimização Google Ads",
    description:
      "Criamos campanhas inteligentes no Google Ads com foco em ROI e conversões",
    color: "from-green-500 to-cyan-500",
  },
];

export function MarketingSection() {
  const [paymentType, setPaymentType] = useState<"monthly" | "annual">(
    "monthly",
  );

  return (
    <Section className="!bg-transparent dark:!bg-transparent">
      <Container>
        <div className="text-center mb-16">
          <div className="inline-flex items-center justify-center w-16 h-16 bg-orange-100 dark:bg-orange-900 rounded-2xl mb-6">
            <Target className="h-8 w-8 text-orange-600 dark:text-orange-400" />
          </div>
          <h2 className="text-3xl sm:text-4xl font-bold text-zinc-900 dark:text-white mb-4">
            Marketing — Google Ads & Meta Ads
          </h2>
          <p className="text-xl text-zinc-600 dark:text-zinc-400 max-w-3xl mx-auto">
            Gestão completa de campanhas digitais para maximizar ROI e
            conversões
          </p>
        </div>

        <div className="mb-20">
          <h3 className="text-2xl font-bold text-zinc-900 dark:text-white mb-8 text-center">
            Como Trabalhamos
          </h3>
          <div className="grid md:grid-cols-2 lg:grid-cols-5 gap-6">
            {processSteps.map((step, index) => {
              const Icon = step.icon;
              return (
                <Card
                  key={index}
                  className="group relative overflow-hidden bg-white/50 dark:bg-zinc-900/50 backdrop-blur-xl border-zinc-200 dark:border-zinc-800 hover:border-orange-400 dark:hover:border-orange-500 transition-all duration-300 hover:scale-105"
                >
                  <CardContent className="p-6 text-center">
                    <div
                      className={`inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-gradient-to-br ${step.color} mb-4 group-hover:scale-110 transition-transform duration-300`}
                    >
                      <Icon className="h-8 w-8 text-white" />
                    </div>
                    <h4 className="text-lg font-bold text-zinc-900 dark:text-white mb-2">
                      {step.title}
                    </h4>
                    <p className="text-sm text-zinc-600 dark:text-zinc-400">
                      {step.description}
                    </p>
                    <div className="mt-4 text-2xl font-bold text-orange-600 dark:text-orange-400">
                      {index + 1}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </div>

        <div className="grid md:grid-cols-2 gap-8">
          {services.marketing.map((service) => {
            const pricing = pricingConfig[service.slug];
            const isMensal =
              service.preco.includes("/mês") ||
              service.tipoPagamento === "mensal";
            const showPaymentSelector =
              pricing && isMensal && service.slug === "gestao-mensal";

            return (
              <Card
                key={service.slug}
                hover
                className="relative flex flex-col h-full group border-2 border-orange-200 dark:border-orange-800 hover:border-orange-400 dark:hover:border-orange-500 transition-all duration-300"
              >
                <CardHeader className="text-center pb-4">
                  <h3 className="text-xl font-bold text-zinc-900 dark:text-white mb-2">
                    {service.titulo}
                  </h3>
                  <p className="text-zinc-600 dark:text-zinc-400 text-sm mb-4">
                    {service.descricao}
                  </p>

                  {showPaymentSelector ? (
                    (() => {
                      const pricing = pricingConfig[service.slug]!;
                      const savings = calculateSavings(service.slug);
                      const priceValue = calculateDynamicPrice(
                        service.slug,
                        paymentType,
                      );
                      return (
                        <div className="text-center mb-3">
                          <div className="flex items-center justify-center gap-2 p-1 bg-zinc-100 dark:bg-zinc-800 rounded-lg mb-3">
                            <button
                              type="button"
                              onClick={() => setPaymentType("monthly")}
                              className={`px-4 py-2 rounded-md font-semibold text-sm transition-all ${
                                paymentType === "monthly"
                                  ? "bg-orange-600 text-white shadow-md"
                                  : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200"
                              }`}
                            >
                              Mensal
                            </button>
                            <button
                              type="button"
                              onClick={() => setPaymentType("annual")}
                              className={`px-4 py-2 rounded-md font-semibold text-sm transition-all relative ${
                                paymentType === "annual"
                                  ? "bg-orange-600 text-white shadow-md"
                                  : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200"
                              }`}
                            >
                              Anual
                              {paymentType === "annual" && (
                                <span className="ml-2 text-xs bg-cyan-500 text-white px-2 py-0.5 rounded-full">
                                  10% OFF
                                </span>
                              )}
                            </button>
                          </div>
                          {paymentType === "annual" && (
                            <div className="text-sm text-zinc-500 dark:text-zinc-400 line-through mb-1">
                              {formatPrice(pricing.monthlyPrice * 12)}
                            </div>
                          )}
                          <div className="text-2xl font-bold text-orange-600 dark:text-orange-400 mb-1">
                            {formatPrice(priceValue)}
                          </div>
                          {paymentType === "annual" ? (
                            <div className="text-sm font-semibold text-green-600 dark:text-green-400">
                              Economia de {formatPrice(savings.amount)} (
                              {savings.percentage}% OFF)
                            </div>
                          ) : (
                            <div className="text-sm text-zinc-600 dark:text-zinc-400">
                              Pagamento mensal recorrente
                            </div>
                          )}
                        </div>
                      );
                    })()
                  ) : (
                    <div className="text-center mb-3">
                      {service.precoOriginal &&
                        service.precoOriginal !== service.preco && (
                          <div className="text-sm text-zinc-500 dark:text-zinc-400 line-through mb-1">
                            {service.precoOriginal}
                          </div>
                        )}
                      {service.precoParcelado ? (
                        <div className="text-2xl font-bold text-orange-600 dark:text-orange-400 mb-1">
                          {service.precoParcelado}
                        </div>
                      ) : (
                        <div className="text-2xl font-bold text-orange-600 dark:text-orange-400 mb-1">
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
                      {service.descontoAnual && (
                        <div className="mt-2 p-2 bg-green-50 dark:bg-green-900/20 rounded-lg border border-green-200 dark:border-green-800">
                          <div className="text-sm font-semibold text-green-700 dark:text-green-300">
                            {service.descontoAnual}
                          </div>
                          <div className="text-xs text-green-600 dark:text-green-400">
                            Pagamento anual: {service.precoAnual}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </CardHeader>

                <CardContent className="pt-0 flex flex-col flex-grow">
                  <ul className="space-y-3 mb-6 flex-grow">
                    {service.features.map((feature, index) => (
                      <li key={index} className="flex items-start space-x-3">
                        <Check className="h-5 w-5 text-cyan-500 flex-shrink-0 mt-0.5" />
                        <span className="text-sm text-zinc-600 dark:text-zinc-400">
                          {feature}
                        </span>
                      </li>
                    ))}
                  </ul>

                  <div className="mt-auto space-y-2">
                    {showPaymentSelector ? (
                      <Button
                        variant="gradient"
                        className="w-full bg-gradient-to-r from-orange-600 to-orange-600 hover:from-orange-700 hover:to-orange-700 shadow-lg hover:shadow-xl transition-all duration-300 group/btn"
                        asChild
                      >
                        <Link
                          href={`/servicos-dev/checkout?item=${
                            service.slug
                          }&name=${encodeURIComponent(
                            service.titulo,
                          )}&description=${encodeURIComponent(
                            service.descricao,
                          )} - ${
                            paymentType === "annual"
                              ? "Pagamento Anual"
                              : "Pagamento Mensal Recorrente"
                          }&price=${calculateDynamicPrice(
                            service.slug,
                            paymentType,
                          )}&type=service&period=${
                            paymentType === "annual" ? "annual" : "mensal"
                          }&paymentType=${paymentType}`}
                        >
                          <Sparkles className="h-4 w-4 mr-2 group-hover/btn:rotate-12 transition-transform duration-300" />
                          {paymentType === "annual"
                            ? "Contratar Anual"
                            : "Contratar Agora"}
                          <ArrowRight className="h-4 w-4 ml-2 group-hover/btn:translate-x-1 transition-transform duration-300" />
                        </Link>
                      </Button>
                    ) : (
                      <>
                        {service.precoParcelado && (
                          <Button
                            variant="gradient"
                            className="w-full bg-gradient-to-r from-orange-600 to-orange-600 hover:from-orange-700 hover:to-orange-700 shadow-lg hover:shadow-xl transition-all duration-300"
                            asChild
                          >
                            <Link
                              href={`/servicos-dev/checkout?item=${
                                service.slug
                              }&name=${encodeURIComponent(
                                service.titulo,
                              )}&description=${encodeURIComponent(
                                service.descricao,
                              )}&price=${extractPrice(
                                service.precoOriginal || service.preco,
                              )}&type=service&paymentType=parcelado&installments=12`}
                            >
                              <Sparkles className="h-4 w-4 mr-2" />
                              {service.precoParcelado}
                            </Link>
                          </Button>
                        )}
                        {isMensal ? (
                          <Button
                            variant="gradient"
                            className="w-full bg-gradient-to-r from-orange-600 to-orange-600 hover:from-orange-700 hover:to-orange-700 shadow-lg hover:shadow-xl transition-all duration-300"
                            asChild
                          >
                            <Link
                              href={`/servicos-dev/checkout?item=${
                                service.slug
                              }&name=${encodeURIComponent(
                                service.titulo,
                              )}&description=${encodeURIComponent(
                                service.descricao,
                              )} - Pagamento Mensal Recorrente&price=${extractPrice(
                                service.preco,
                              )}&type=service&period=mensal`}
                            >
                              <Sparkles className="h-4 w-4 mr-2" />
                              Contratar Agora
                            </Link>
                          </Button>
                        ) : (
                          <Button
                            variant="outline"
                            className="w-full border-2 border-orange-500 text-orange-600 dark:text-orange-400 hover:bg-orange-50 dark:hover:bg-orange-950 transition-all duration-300"
                            asChild
                          >
                            <Link
                              href={`/servicos-dev/checkout?item=${
                                service.slug
                              }&name=${encodeURIComponent(
                                service.titulo,
                              )}&description=${encodeURIComponent(
                                service.descricao,
                              )}&price=${extractPrice(
                                service.preco,
                              )}&type=service&paymentType=avista`}
                            >
                              <Sparkles className="h-4 w-4 mr-2" />
                              {service.preco}
                            </Link>
                          </Button>
                        )}
                      </>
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
