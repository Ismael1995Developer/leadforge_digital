"use client";

import { Container } from "@/components/ui/Container";
import { Section } from "@/components/ui/Section";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { services } from "@/content/services";
import { Check, Target, Sparkles } from "lucide-react";
import Link from "next/link";

// Função para extrair valor numérico do preço
const extractPrice = (priceString: string): string => {
  const cleaned = priceString.replace(/[^\d,.]/g, "");
  if (cleaned.includes(",")) {
    return cleaned.replace(/\./g, "").replace(",", ".");
  }
  return cleaned.replace(/\./g, "");
};

export function MarketingSection() {
  return (
    <Section className="!bg-transparent dark:!bg-transparent">
      <Container>
        <div className="text-center mb-16">
          <div className="inline-flex items-center justify-center w-16 h-16 bg-amber-100 dark:bg-amber-900 rounded-2xl mb-6">
            <Target className="h-8 w-8 text-amber-600 dark:text-amber-400" />
          </div>
          <h2 className="text-3xl sm:text-4xl font-bold text-zinc-900 dark:text-white mb-4">
            Marketing — Google Ads & Meta Ads
          </h2>
          <p className="text-xl text-zinc-600 dark:text-zinc-400 max-w-3xl mx-auto">
            Gestão completa de campanhas digitais para maximizar ROI e
            conversões
          </p>
        </div>

        <div className="grid md:grid-cols-2 gap-8">
          {services.marketing.map((service) => {
            // Determinar o preço base para o checkout
            const basePrice = service.precoOriginal
              ? extractPrice(service.precoOriginal.replace("/mês", "").trim())
              : extractPrice(service.preco.replace("/mês", "").trim());

            // Verificar se é serviço mensal recorrente
            const isMensal =
              service.preco.includes("/mês") ||
              service.tipoPagamento === "mensal";

            return (
              <Card
                key={service.slug}
                hover
                className="relative flex flex-col h-full"
              >
                <CardHeader className="text-center pb-4">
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
                      <div className="text-2xl font-bold text-amber-600 dark:text-amber-400 mb-1">
                        {service.precoParcelado}
                      </div>
                    ) : (
                      <div className="text-2xl font-bold text-amber-600 dark:text-amber-400 mb-1">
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
                </CardHeader>

                <CardContent className="pt-0 flex flex-col flex-grow">
                  <ul className="space-y-3 mb-6 flex-grow">
                    {service.features.map((feature, index) => (
                      <li key={index} className="flex items-start space-x-3">
                        <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                        <span className="text-sm text-zinc-600 dark:text-zinc-400">
                          {feature}
                        </span>
                      </li>
                    ))}
                  </ul>

                  <div className="mt-auto space-y-2">
                    {/* Botão parcelado (se houver) */}
                    {service.precoParcelado && (
                      <Button variant="gradient" className="w-full" asChild>
                        <Link
                          href={`/servicos/checkout?item=${service.slug}&name=${encodeURIComponent(service.titulo)}&description=${encodeURIComponent(service.descricao)}&price=${basePrice}&type=service&paymentType=parcelado&installments=12`}
                        >
                          <Sparkles className="h-4 w-4 mr-2" />
                          {service.precoParcelado}
                        </Link>
                      </Button>
                    )}
                    {/* Botão à vista ou mensal */}
                    {isMensal ? (
                      <Button variant="gradient" className="w-full" asChild>
                        <Link
                          href={`/servicos/checkout?item=${service.slug}&name=${encodeURIComponent(service.titulo)}&description=${encodeURIComponent(service.descricao)} - Pagamento Mensal Recorrente&price=${basePrice}&type=service&period=mensal`}
                        >
                          <Sparkles className="h-4 w-4 mr-2" />
                          Contratar Agora
                        </Link>
                      </Button>
                    ) : (
                      <Button variant="outline" className="w-full" asChild>
                        <Link
                          href={`/servicos/checkout?item=${service.slug}&name=${encodeURIComponent(service.titulo)}&description=${encodeURIComponent(service.descricao)}&price=${extractPrice(service.preco)}&type=service&paymentType=avista`}
                        >
                          <Sparkles className="h-4 w-4 mr-2" />
                          {service.preco}
                        </Link>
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
