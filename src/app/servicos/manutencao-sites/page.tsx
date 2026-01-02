import { Container } from "@/components/ui/Container";
import { Section } from "@/components/ui/Section";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Wrench, Shield, TrendingUp, Server } from "lucide-react";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Manutenção de Sites | Atualizações e Suporte Técnico",
  description: "Manutenção completa de sites com atualizações, correções, monitoramento e melhorias contínuas. R$ 199,00/mês.",
  openGraph: {
    title: "Manutenção de Sites | Atualizações e Suporte Técnico",
    description: "Manutenção completa de sites com atualizações, correções e monitoramento.",
  },
};

export default function ManutencaoSitesPage() {
  return (
    <div className="min-h-screen bg-zinc-900">
        <Section className="pt-32 !bg-transparent dark:!bg-transparent">
          <Container>
            <div className="text-center mb-16">
              <Wrench className="h-16 w-16 text-indigo-600 dark:text-indigo-400 mx-auto mb-6" />
              <h1 className="text-4xl sm:text-5xl font-bold text-zinc-900 dark:text-white mb-6">
                Manutenção de Sites
              </h1>
              <p className="text-xl text-zinc-600 dark:text-zinc-400 max-w-3xl mx-auto">
                Atualizações, correções, monitoramento e melhorias contínuas para seu site.
              </p>
            </div>

            <div className="max-w-4xl mx-auto">
              <Card>
                <CardHeader>
                  <div className="text-center mb-6">
                    <div className="text-4xl font-bold text-indigo-600 dark:text-indigo-400 mb-2">
                      R$ 199,00/mês
                    </div>
                    <p className="text-zinc-600 dark:text-zinc-400">
                      Manutenção completa e suporte técnico
                    </p>
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="grid md:grid-cols-2 gap-6 mb-8">
                    <div className="flex items-start space-x-3">
                      <Shield className="h-6 w-6 text-emerald-500 flex-shrink-0 mt-1" />
                      <div>
                        <h3 className="font-semibold text-zinc-900 dark:text-white mb-1">
                          Atualizações de Segurança
                        </h3>
                        <p className="text-sm text-zinc-600 dark:text-zinc-400">
                          Correções mensais de segurança
                        </p>
                      </div>
                    </div>
                    <div className="flex items-start space-x-3">
                      <TrendingUp className="h-6 w-6 text-emerald-500 flex-shrink-0 mt-1" />
                      <div>
                        <h3 className="font-semibold text-zinc-900 dark:text-white mb-1">
                          Monitoramento de Performance
                        </h3>
                        <p className="text-sm text-zinc-600 dark:text-zinc-400">
                          Acompanhamento constante
                        </p>
                      </div>
                    </div>
                    <div className="flex items-start space-x-3">
                      <Server className="h-6 w-6 text-emerald-500 flex-shrink-0 mt-1" />
                      <div>
                        <h3 className="font-semibold text-zinc-900 dark:text-white mb-1">
                          Backups Automáticos
                        </h3>
                        <p className="text-sm text-zinc-600 dark:text-zinc-400">
                          Backup diário + verificação
                        </p>
                      </div>
                    </div>
                    <div className="flex items-start space-x-3">
                      <Wrench className="h-6 w-6 text-emerald-500 flex-shrink-0 mt-1" />
                      <div>
                        <h3 className="font-semibold text-zinc-900 dark:text-white mb-1">
                          Correções Rápidas
                        </h3>
                        <p className="text-sm text-zinc-600 dark:text-zinc-400">
                          Suporte rápido para problemas
                        </p>
                      </div>
                    </div>
                  </div>
                  <Button variant="primary" className="w-full" asChild>
                    <a href="/servicos/checkout?item=manutencao&name=Manutenção+de+Sites&description=Atualizações,+correções+e+monitoramento&price=199&type=service&period=mensal">
                      Contratar Manutenção
                    </a>
                  </Button>
                </CardContent>
              </Card>
            </div>
          </Container>
        </Section>
    </div>
  );
}

