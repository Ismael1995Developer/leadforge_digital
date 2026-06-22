"use client";

import { Container } from "../../components/ui/Container";
import { Section } from "../../components/ui/Section";
import { Card, CardContent } from "../../components/ui/Card";
import {
  Target,
  Search,
  Gauge,
  Plug,
  TrendingUp,
  Workflow,
  BarChart3,
  Sparkles,
} from "lucide-react";

const differentiators = [
  {
    icon: Target,
    title: "Estratégia",
    description:
      "Planejamento focado em resultados e crescimento do seu negócio",
    color: "from-navy-500 to-cyan-600",
  },
  {
    icon: Search,
    title: "SEO Técnico",
    description: "Otimização avançada para aparecer no topo das buscas",
    color: "from-blue-500 to-cyan-600",
  },
  {
    icon: Gauge,
    title: "Performance",
    description: "Sites ultrarrápidos que convertem mais e ranqueiam melhor",
    color: "from-cyan-500 to-cyan-600",
  },
  {
    icon: Plug,
    title: "Integrações",
    description: "Conecte com todas as ferramentas que seu negócio precisa",
    color: "from-orange-500 to-red-600",
  },
  {
    icon: TrendingUp,
    title: "Funil",
    description: "Estrutura completa de conversão desde o primeiro contato",
    color: "from-cyan-500 to-orange-600",
  },
  {
    icon: Workflow,
    title: "Automação",
    description:
      "Automatize processos e economize tempo com workflows inteligentes",
    color: "from-orange-500 to-orange-600",
  },
  {
    icon: BarChart3,
    title: "Análise de Dados",
    description: "Métricas e insights para tomar decisões baseadas em dados",
    color: "from-cyan-500 to-blue-600",
  },
];

export function BeyondWebsiteSection() {
  return (
    <Section className="py-20 bg-gradient-to-b from-zinc-900 via-zinc-950 to-zinc-900">
      <Container>
        <div className="max-w-7xl mx-auto">
          <div className="text-center mb-16 animate-fade-in-up">
            <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-orange-400/10 border border-orange-400/20 mb-6 backdrop-blur-sm">
              <Sparkles className="h-4 w-4 text-orange-400" />
              <span className="text-sm font-semibold text-orange-400">
                Muito além de um site
              </span>
            </div>
            <h2 className="text-4xl sm:text-5xl lg:text-6xl font-bold mb-6 bg-gradient-to-r from-white via-orange-100 to-cyan-100 bg-clip-text text-transparent">
              Agência com visão de
              <br />
              <span className="bg-gradient-to-r from-orange-300 via-cyan-300 to-cyan-300 bg-clip-text text-transparent">
                crescimento digital
              </span>
            </h2>
            <p className="text-xl text-zinc-400 max-w-3xl mx-auto leading-relaxed">
              Não entregamos apenas um site. Criamos presença digital completa
              que gera leads, organiza atendimento e faz seu negócio crescer.
            </p>
          </div>

          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
            {differentiators.map((item, index) => {
              const Icon = item.icon;
              return (
                <div
                  key={index}
                  className="animate-fade-in-up"
                  style={{ animationDelay: `${index * 0.1}s` }}
                >
                  <Card className="group relative overflow-hidden bg-white/5 backdrop-blur-xl border-zinc-700/50 hover:border-navy-500/50 hover:bg-white/10 transition-all duration-500 hover:scale-[1.02] hover:shadow-xl hover:shadow-navy-500/10">
                    <CardContent className="p-6">
                      <div
                        className={`inline-flex items-center justify-center w-14 h-14 rounded-xl bg-gradient-to-br ${item.color} mb-4 group-hover:scale-110 group-hover:rotate-3 transition-all duration-300`}
                      >
                        <Icon className="h-7 w-7 text-white" />
                      </div>
                      <h3 className="text-xl font-bold text-white mb-3">
                        {item.title}
                      </h3>
                      <p className="text-sm text-zinc-300 leading-relaxed">
                        {item.description}
                      </p>
                    </CardContent>
                  </Card>
                </div>
              );
            })}
          </div>

          <div
            className="mt-16 text-center animate-fade-in-up"
            style={{ animationDelay: "0.7s" }}
          >
            <p className="text-lg text-zinc-400 mb-6">
              Pronto para transformar sua presença digital?
            </p>
            <div className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-gradient-to-r from-orange-500/20 to-cyan-500/20 border border-orange-500/30 backdrop-blur-sm">
              <Target className="h-5 w-5 text-orange-400" />
              <span className="text-sm font-semibold text-orange-300">
                Vamos conversar sobre seu projeto
              </span>
            </div>
          </div>
        </div>
      </Container>
    </Section>
  );
}
