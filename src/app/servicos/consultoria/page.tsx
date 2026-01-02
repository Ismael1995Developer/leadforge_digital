import { Container } from "@/components/ui/Container";
import { Section } from "@/components/ui/Section";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Lightbulb, Target, TrendingUp, Users } from "lucide-react";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Consultoria Técnica | Desenvolvimento e Arquitetura de Software",
  description: "Consultoria técnica especializada em desenvolvimento web, arquitetura de software e otimização de projetos.",
  openGraph: {
    title: "Consultoria Técnica | Desenvolvimento e Arquitetura",
    description: "Consultoria técnica especializada em desenvolvimento web e arquitetura de software.",
  },
};

export default function ConsultoriaPage() {
  return (
    <div className="min-h-screen">
        <Section className="pt-32">
          <Container>
            <div className="text-center mb-16">
              <Lightbulb className="h-16 w-16 text-amber-600 dark:text-amber-400 mx-auto mb-6" />
              <h1 className="text-4xl sm:text-5xl font-bold text-zinc-900 dark:text-white mb-6">
                Consultoria Técnica
              </h1>
              <p className="text-xl text-zinc-600 dark:text-zinc-400 max-w-3xl mx-auto">
                Consultoria especializada em desenvolvimento web, arquitetura de software e otimização de projetos.
              </p>
            </div>

            <div className="grid md:grid-cols-2 gap-8 max-w-5xl mx-auto">
              <Card hover>
                <CardHeader>
                  <Target className="h-12 w-12 text-amber-600 dark:text-amber-400 mb-4" />
                  <h2 className="text-2xl font-bold text-zinc-900 dark:text-white mb-2">
                    Arquitetura de Software
                  </h2>
                  <p className="text-zinc-600 dark:text-zinc-400">
                    Definição de arquitetura escalável e manutenível para seus projetos.
                  </p>
                </CardHeader>
              </Card>

              <Card hover>
                <CardHeader>
                  <TrendingUp className="h-12 w-12 text-amber-600 dark:text-amber-400 mb-4" />
                  <h2 className="text-2xl font-bold text-zinc-900 dark:text-white mb-2">
                    Otimização de Performance
                  </h2>
                  <p className="text-zinc-600 dark:text-zinc-400">
                    Análise e otimização de performance de aplicações web.
                  </p>
                </CardHeader>
              </Card>

              <Card hover>
                <CardHeader>
                  <Users className="h-12 w-12 text-amber-600 dark:text-amber-400 mb-4" />
                  <h2 className="text-2xl font-bold text-zinc-900 dark:text-white mb-2">
                    Code Review
                  </h2>
                  <p className="text-zinc-600 dark:text-zinc-400">
                    Revisão de código e boas práticas de desenvolvimento.
                  </p>
                </CardHeader>
              </Card>

              <Card hover>
                <CardHeader>
                  <Lightbulb className="h-12 w-12 text-amber-600 dark:text-amber-400 mb-4" />
                  <h2 className="text-2xl font-bold text-zinc-900 dark:text-white mb-2">
                    Mentoria Técnica
                  </h2>
                  <p className="text-zinc-600 dark:text-zinc-400">
                    Orientação técnica para equipes de desenvolvimento.
                  </p>
                </CardHeader>
              </Card>
            </div>

            <div className="text-center mt-12">
              <Button variant="gradient" size="lg" asChild>
                <a href="https://wa.me/555499961487?text=Olá! Gostaria de saber mais sobre consultoria técnica." target="_blank" rel="noopener noreferrer">
                  Solicitar Consultoria
                </a>
              </Button>
            </div>
          </Container>
        </Section>
    </div>
  );
}

