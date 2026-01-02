import { Container } from "@/components/ui/Container";
import { Section } from "@/components/ui/Section";
import { Card, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Lock, BookOpen } from "lucide-react";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Área de Acesso | Produtos Digitais",
  description: "Acesse seus produtos digitais adquiridos.",
  robots: "noindex, nofollow", // Área de acesso não deve ser indexada
};

export default function AcessoPage() {
  return (
    <div className="min-h-screen">
        <Section className="pt-32">
          <Container>
            <div className="max-w-md mx-auto">
              <div className="text-center mb-8">
                <Lock className="h-16 w-16 text-purple-600 dark:text-purple-400 mx-auto mb-4" />
                <h1 className="text-3xl font-bold text-zinc-900 dark:text-white mb-4">
                  Área de Acesso
                </h1>
                <p className="text-zinc-600 dark:text-zinc-400">
                  Acesse seus produtos digitais adquiridos
                </p>
              </div>

              <Card>
                <CardContent className="p-8">
                  <div className="text-center space-y-4">
                    <p className="text-zinc-600 dark:text-zinc-400">
                      Em breve, a área de acesso estará disponível com integração Hotmart para entrega automática de produtos.
                    </p>
                    <Button variant="primary" className="w-full" asChild>
                      <a href="/produtos-digitais">
                        <BookOpen className="h-4 w-4 mr-2" />
                        Ver Produtos Disponíveis
                      </a>
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </div>
          </Container>
        </Section>
    </div>
  );
}

