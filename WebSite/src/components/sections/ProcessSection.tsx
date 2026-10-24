"use client";

import { Container } from "@frontend/components/ui/Container";
import { Section } from "@frontend/components/ui/Section";
import { Card, CardContent } from "@frontend/components/ui/Card";
import { AnimatedGridPattern } from "@frontend/components/ui/magicui/AnimatedGridPattern";
import {
  Search,
  Layout,
  Code2,
  TestTube,
  Rocket,
  CheckCircle2,
} from "lucide-react";

const steps = [
  {
    number: "01",
    icon: Search,
    title: "Diagnóstico do negócio",
    description:
      "Entendemos seu negócio, público e objetivos para traçar o caminho digital mais eficiente.",
    color: "from-navy-500 to-cyan-600",
  },
  {
    number: "02",
    icon: Layout,
    title: "Planejamento da presença digital",
    description:
      "Definimos canais, oferta, conteúdo e estrutura de captação alinhados à sua meta.",
    color: "from-cyan-500 to-orange-600",
  },
  {
    number: "03",
    icon: Code2,
    title: "Criação dos ativos",
    description:
      "Site, campanhas, CRM e automações: montamos tudo o que o negócio precisa para vender.",
    color: "from-orange-500 to-orange-600",
  },
  {
    number: "04",
    icon: TestTube,
    title: "Publicação, testes e rastreamento",
    description:
      "Colocamos no ar com rastreamento de leads e medição de cada etapa do funil.",
    color: "from-orange-500 to-cyan-600",
  },
  {
    number: "05",
    icon: Rocket,
    title: "Otimização e melhoria contínua",
    description:
      "Acompanhamento mensal: lemos os dados, ajustamos as campanhas e melhoramos os resultados.",
    color: "from-cyan-500 to-cyan-600",
  },
];

export function ProcessSection() {
  return (
    <Section
      id="como-funciona"
      background="dark"
      className="relative overflow-hidden py-20"
    >
      <AnimatedGridPattern
        numSquares={18}
        maxOpacity={0.22}
        duration={5}
        className="stroke-white/[0.06] text-orange-400 [-webkit-mask-image:radial-gradient(ellipse_at_50%_25%,black_35%,transparent_85%)] [mask-image:radial-gradient(ellipse_at_50%_25%,black_35%,transparent_85%)]"
      />
      <Container className="relative z-10">
        <div className="max-w-7xl mx-auto">
          <div className="text-center mb-16">
            <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-cyan-500/10 border border-cyan-500/20 mb-6 backdrop-blur-sm">
              <CheckCircle2 className="h-4 w-4 text-cyan-400" />
              <span className="text-sm font-semibold text-cyan-400">
                Como Funciona
              </span>
            </div>
            <h2 className="text-4xl sm:text-5xl lg:text-6xl font-bold mb-6 bg-gradient-to-r from-white via-cyan-100 to-orange-100 bg-clip-text text-transparent">
              Processo claro e <br />
              <span className="bg-gradient-to-r from-cyan-300 via-orange-300 to-orange-300 bg-clip-text text-transparent">
                previsível
              </span>
            </h2>
            <p className="text-xl text-zinc-300 max-w-3xl mx-auto leading-relaxed">
              Um processo de crescimento digital em 5 etapas: do diagnóstico à
              otimização contínua, com transparência e resultados a cada mês.
            </p>
          </div>

          <div className="relative">
            <div className="hidden lg:block absolute top-24 left-0 right-0 h-0.5 bg-gradient-to-r from-navy-500 via-orange-500 to-cyan-500 opacity-20" />

            <div className="grid md:grid-cols-2 lg:grid-cols-5 gap-6 lg:gap-4">
              {steps.map((step, index) => {
                const Icon = step.icon;
                return (
                  <div key={index} className="relative">
                    <div className="absolute -top-4 left-1/2 transform -translate-x-1/2 z-10 lg:relative lg:top-0 lg:left-0 lg:transform-none lg:mb-4">
                      <div
                        className={`w-12 h-12 rounded-full bg-gradient-to-br ${step.color} flex items-center justify-center border-4 border-navy-950 shadow-lg`}
                      >
                        <span className="text-sm font-bold text-white">
                          {step.number}
                        </span>
                      </div>
                    </div>

                    <Card className="group relative overflow-hidden bg-white/5 backdrop-blur-xl border-zinc-700/50 hover:border-cyan-500/50 hover:bg-white/10 transition-all duration-500 hover:scale-[1.02] hover:shadow-xl hover:shadow-cyan-500/10 mt-8 lg:mt-0">
                      <CardContent className="p-6 pt-12 lg:pt-6 text-center">
                        <div
                          className={`inline-flex items-center justify-center w-14 h-14 rounded-xl bg-gradient-to-br ${step.color} mb-4 group-hover:scale-110 group-hover:rotate-3 transition-all duration-300 mx-auto`}
                        >
                          <Icon className="h-7 w-7 text-white" />
                        </div>
                        <h3 className="text-lg font-bold text-white mb-3">
                          {step.title}
                        </h3>
                        <p className="text-sm text-zinc-200 leading-relaxed">
                          {step.description}
                        </p>
                      </CardContent>
                    </Card>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="mt-16 text-center">
            <p className="text-lg text-zinc-300 mb-4">
              Quer saber mais sobre como trabalhamos?
            </p>
            <div className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-gradient-to-r from-cyan-500/20 to-orange-500/20 border border-cyan-500/30 backdrop-blur-sm">
              <Rocket className="h-5 w-5 text-cyan-400" />
              <span className="text-sm font-semibold text-cyan-300">
                Vamos conversar sobre seu projeto
              </span>
            </div>
          </div>
        </div>
      </Container>
    </Section>
  );
}
