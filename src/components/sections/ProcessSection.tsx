"use client";

import { Container } from "../../components/ui/Container";
import { Section } from "../../components/ui/Section";
import { Card, CardContent } from "../../components/ui/Card";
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
    title: "Diagnóstico Estratégico",
    description:
      "Analisamos seu negócio, público-alvo e objetivos para criar uma estratégia digital personalizada.",
    color: "from-indigo-500 to-purple-600",
  },
  {
    number: "02",
    icon: Layout,
    title: "Arquitetura e Planejamento",
    description:
      "Estruturação técnica completa: arquitetura, design, funcionalidades e cronograma detalhado.",
    color: "from-purple-500 to-pink-600",
  },
  {
    number: "03",
    icon: Code2,
    title: "Desenvolvimento",
    description:
      "Código limpo, moderno e otimizado. Desenvolvimento ágil com entregas incrementais e feedback contínuo.",
    color: "from-pink-500 to-rose-600",
  },
  {
    number: "04",
    icon: TestTube,
    title: "Testes e Performance",
    description:
      "Testes rigorosos, otimização de performance e validação em ambiente de testes antes do lançamento.",
    color: "from-orange-500 to-red-600",
  },
  {
    number: "05",
    icon: Rocket,
    title: "Entrega e Acompanhamento",
    description:
      "Lançamento oficial, treinamento completo e suporte contínuo para garantir o sucesso do projeto.",
    color: "from-emerald-500 to-teal-600",
  },
];

export function ProcessSection() {
  return (
    <Section className="py-20 bg-zinc-950">
      <Container>
        <div className="max-w-7xl mx-auto">
          <div className="text-center mb-16 animate-fade-in-up">
            <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-purple-500/10 border border-purple-500/20 mb-6 backdrop-blur-sm">
              <CheckCircle2 className="h-4 w-4 text-purple-400" />
              <span className="text-sm font-semibold text-purple-400">
                Como Funciona
              </span>
            </div>
            <h2 className="text-4xl sm:text-5xl lg:text-6xl font-bold mb-6 bg-gradient-to-r from-white via-purple-100 to-pink-100 bg-clip-text text-transparent">
              Processo claro e
              <br />
              <span className="bg-gradient-to-r from-purple-300 via-pink-300 to-rose-300 bg-clip-text text-transparent">
                previsível
              </span>
            </h2>
            <p className="text-xl text-zinc-400 max-w-3xl mx-auto leading-relaxed">
              Um processo estruturado em 5 etapas que garante qualidade,
              transparência e resultados desde o primeiro contato.
            </p>
          </div>

          <div className="relative">
            <div className="hidden lg:block absolute top-24 left-0 right-0 h-0.5 bg-gradient-to-r from-indigo-500 via-pink-500 to-emerald-500 opacity-20" />

            <div className="grid md:grid-cols-2 lg:grid-cols-5 gap-6 lg:gap-4">
              {steps.map((step, index) => {
                const Icon = step.icon;
                return (
                  <div
                    key={index}
                    className="relative animate-fade-in-up"
                    style={{ animationDelay: `${index * 0.15}s` }}
                  >
                    <div className="absolute -top-4 left-1/2 transform -translate-x-1/2 z-10 lg:relative lg:top-0 lg:left-0 lg:transform-none lg:mb-4">
                      <div
                        className={`w-12 h-12 rounded-full bg-gradient-to-br ${step.color} flex items-center justify-center border-4 border-zinc-950 shadow-lg`}
                      >
                        <span className="text-sm font-bold text-white">
                          {step.number}
                        </span>
                      </div>
                    </div>

                    <Card className="group relative overflow-hidden bg-white/5 backdrop-blur-xl border-zinc-700/50 hover:border-purple-500/50 hover:bg-white/10 transition-all duration-500 hover:scale-[1.02] hover:shadow-xl hover:shadow-purple-500/10 mt-8 lg:mt-0">
                      <CardContent className="p-6 pt-12 lg:pt-6 text-center">
                        <div
                          className={`inline-flex items-center justify-center w-14 h-14 rounded-xl bg-gradient-to-br ${step.color} mb-4 group-hover:scale-110 group-hover:rotate-3 transition-all duration-300 mx-auto`}
                        >
                          <Icon className="h-7 w-7 text-white" />
                        </div>
                        <h3 className="text-lg font-bold text-white mb-3">
                          {step.title}
                        </h3>
                        <p className="text-sm text-zinc-300 leading-relaxed">
                          {step.description}
                        </p>
                      </CardContent>
                    </Card>
                  </div>
                );
              })}
            </div>
          </div>

          <div
            className="mt-16 text-center animate-fade-in-up"
            style={{ animationDelay: "0.75s" }}
          >
            <p className="text-lg text-zinc-400 mb-4">
              Quer saber mais sobre como trabalhamos?
            </p>
            <div className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-gradient-to-r from-purple-500/20 to-pink-500/20 border border-purple-500/30 backdrop-blur-sm">
              <Rocket className="h-5 w-5 text-purple-400" />
              <span className="text-sm font-semibold text-purple-300">
                Vamos conversar sobre seu projeto
              </span>
            </div>
          </div>
        </div>
      </Container>
    </Section>
  );
}
