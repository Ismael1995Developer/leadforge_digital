"use client";

import { Container } from "@/components/ui/Container";
import { Section } from "@/components/ui/Section";
import { Card, CardContent } from "@/components/ui/Card";
import { GraduationCap, Briefcase, Eye, HeadphonesIcon } from "lucide-react";

const advantages = [
  {
    icon: GraduationCap,
    title: "Formação Técnica + Engenharia",
    description:
      "Conhecimento sólido em desenvolvimento e engenharia de software",
  },
  {
    icon: Briefcase,
    title: "Experiência com Projetos Reais",
    description:
      "Trabalho com projetos reais, desde pequenos sites até sistemas complexos",
  },
  {
    icon: Eye,
    title: "Visão Técnica e de Negócio",
    description: "Entendo tanto o código quanto as necessidades do seu negócio",
  },
  {
    icon: HeadphonesIcon,
    title: "Suporte e Acompanhamento",
    description:
      "Acompanhamento contínuo e suporte para garantir o sucesso do projeto",
  },
];

export function Authority() {
  return (
    <Section
      id="sobre"
      background="gradient"
      className="bg-gradient-to-br from-indigo-600 via-purple-600 to-indigo-800"
    >
      <Container>
        <div className="text-center mb-12">
          <h2 className="text-3xl sm:text-4xl font-bold text-white mb-4">
            Por que trabalhar comigo?
          </h2>
          <p className="text-lg text-zinc-200 max-w-2xl mx-auto">
            Profissionalismo, experiência e dedicação em cada projeto
          </p>
        </div>

        <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-6">
          {advantages.map((advantage, index) => {
            const Icon = advantage.icon;
            return (
              <Card
                key={index}
                className="bg-white/10 backdrop-blur-sm border-white/20 hover:bg-white/20 transition-all duration-300"
              >
                <CardContent className="p-6 text-center">
                  <div className="w-16 h-16 rounded-2xl bg-white/20 flex items-center justify-center mx-auto mb-4">
                    <Icon className="h-8 w-8 text-white" />
                  </div>
                  <h3 className="text-lg font-bold text-white mb-2">
                    {advantage.title}
                  </h3>
                  <p className="text-sm text-zinc-200 leading-relaxed">
                    {advantage.description}
                  </p>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </Container>
    </Section>
  );
}
