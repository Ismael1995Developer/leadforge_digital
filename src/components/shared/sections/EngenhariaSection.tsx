"use client";

import { useState } from "react";
import { Container } from "@/components/ui/Container";
import { Section } from "@/components/ui/Section";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import PriceTablePopup from "@/app/servicos/components/PriceTablePopup";
import { services } from "@/content/services";
import { Check, Wrench, MessageCircle, Calculator } from "lucide-react";

export function EngenhariaSection() {
  const [isPriceTableOpen, setIsPriceTableOpen] = useState(false);

  return (
    <>
      <Section className="!bg-transparent dark:!bg-transparent">
        <Container>
          <div className="text-center mb-16">
            <div className="inline-flex items-center justify-center w-16 h-16 bg-sky-100 dark:bg-sky-900 rounded-2xl mb-6">
              <Wrench className="h-8 w-8 text-sky-600 dark:text-sky-400" />
            </div>
            <h2 className="text-3xl sm:text-4xl font-bold text-zinc-900 dark:text-white mb-4">
              Engenharia — Projetos Fotovoltaicos e Elétricos
            </h2>
            <p className="text-xl text-zinc-600 dark:text-zinc-400 max-w-3xl mx-auto">
              Projetos técnicos com conformidade normativa e foco em eficiência
              energética
            </p>
          </div>

          <div className="grid md:grid-cols-3 gap-8">
            {/* Primeiro Card - Projeto Fotovoltaico */}
            <Card hover className="relative flex flex-col h-full">
              <CardHeader className="text-center pb-4">
                <h3 className="text-xl font-bold text-zinc-900 dark:text-white mb-2">
                  {services.engenharia[0].titulo}
                </h3>
                <p className="text-zinc-600 dark:text-zinc-400 text-sm mb-4">
                  {services.engenharia[0].descricao}
                </p>
                <div className="text-2xl font-bold text-sky-600 dark:text-sky-400">
                  {services.engenharia[0].preco}
                </div>
              </CardHeader>

              <CardContent className="pt-0 flex flex-col flex-grow">
                <ul className="space-y-3 mb-6 flex-grow">
                  {services.engenharia[0].features.map(
                    (feature, featureIndex) => (
                      <li
                        key={featureIndex}
                        className="flex items-start space-x-3"
                      >
                        <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                        <span className="text-sm text-zinc-600 dark:text-zinc-400">
                          {feature}
                        </span>
                      </li>
                    ),
                  )}
                </ul>

                <div className="mt-auto">
                  <Button variant="outline" className="w-full" asChild>
                    <a
                      href={`https://wa.me/555499961487?text=Olá! Gostaria de saber mais sobre o ${services.engenharia[0].titulo} - ${services.engenharia[0].descricao} - Preço: ${services.engenharia[0].preco}`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <MessageCircle className="h-4 w-4 mr-2" />
                      Quero orçar!
                    </a>
                  </Button>
                </div>
              </CardContent>
            </Card>

            {/* Card de Personalização no Meio */}
            <Card className="relative border-2 border-dashed border-sky-300 dark:border-sky-600 bg-gradient-to-r from-sky-50 to-blue-50 dark:from-sky-900/20 dark:to-blue-900/20 hover:shadow-xl transition-all duration-300">
              <CardContent className="text-center py-8 h-full flex flex-col justify-center">
                <div className="flex flex-col items-center space-y-4">
                  <div className="w-16 h-16 bg-gradient-to-r from-sky-500 to-blue-600 rounded-2xl flex items-center justify-center">
                    <Calculator className="h-8 w-8 text-white" />
                  </div>
                  <div>
                    <h3 className="text-xl font-bold text-zinc-900 dark:text-white mb-2">
                      Personalização de Projeto
                    </h3>
                    <p className="text-zinc-600 dark:text-zinc-400 text-sm mb-4">
                      Precisa de um orçamento personalizado? Use nossa
                      calculadora de preços para projetos fotovoltaicos com
                      cálculo progressivo por faixas de potência.
                    </p>
                  </div>
                  <Button
                    variant="gradient"
                    className="w-full"
                    onClick={() => setIsPriceTableOpen(true)}
                  >
                    <Calculator className="h-4 w-4 mr-2" />
                    Calcular Preço Personalizado
                  </Button>
                </div>
              </CardContent>
            </Card>

            {/* Segundo Card - Projeto Elétrico */}
            <Card hover className="relative flex flex-col h-full">
              <CardHeader className="text-center pb-4">
                <h3 className="text-xl font-bold text-zinc-900 dark:text-white mb-2">
                  {services.engenharia[1].titulo}
                </h3>
                <p className="text-zinc-600 dark:text-zinc-400 text-sm mb-4">
                  {services.engenharia[1].descricao}
                </p>
                <div className="text-2xl font-bold text-sky-600 dark:text-sky-400">
                  {services.engenharia[1].preco}
                </div>
              </CardHeader>

              <CardContent className="pt-0 flex flex-col flex-grow">
                <ul className="space-y-3 mb-6 flex-grow">
                  {services.engenharia[1].features.map(
                    (feature, featureIndex) => (
                      <li
                        key={featureIndex}
                        className="flex items-start space-x-3"
                      >
                        <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                        <span className="text-sm text-zinc-600 dark:text-zinc-400">
                          {feature}
                        </span>
                      </li>
                    ),
                  )}
                </ul>

                <div className="mt-auto">
                  <Button variant="outline" className="w-full" asChild>
                    <a
                      href={`https://wa.me/555499961487?text=Olá! Gostaria de saber mais sobre o ${services.engenharia[1].titulo} - ${services.engenharia[1].descricao} - Preço: ${services.engenharia[1].preco}`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <MessageCircle className="h-4 w-4 mr-2" />
                      Quero orçar!
                    </a>
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>
        </Container>
      </Section>

      {/* Popup da Tabela de Preços */}
      <PriceTablePopup
        isOpen={isPriceTableOpen}
        onClose={() => setIsPriceTableOpen(false)}
      />
    </>
  );
}

