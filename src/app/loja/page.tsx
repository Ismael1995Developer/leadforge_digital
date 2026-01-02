import { Container } from "@/components/ui/Container";
import { Section } from "@/components/ui/Section";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { ShoppingBag, Package, Truck, Shield } from "lucide-react";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Loja | Produtos Premium",
  description: "Explore nossa seleção de produtos premium com entrega rápida e garantia de qualidade.",
  openGraph: {
    title: "Loja | Produtos Premium",
    description: "Explore nossa seleção de produtos premium.",
  },
};

export default function LojaPage() {
  return (
    <div className="min-h-screen bg-zinc-900">
        <Section className="pt-32 !bg-transparent dark:!bg-transparent">
          <Container>
            <div className="text-center mb-16">
              <ShoppingBag className="h-16 w-16 text-indigo-600 dark:text-indigo-400 mx-auto mb-6" />
              <h1 className="text-4xl sm:text-5xl font-bold text-zinc-900 dark:text-white mb-6">
                Nossa Loja
              </h1>
              <p className="text-xl text-zinc-600 dark:text-zinc-400 max-w-3xl mx-auto">
                Explore nossa seleção de produtos premium com entrega rápida e garantia de qualidade.
              </p>
            </div>

            <div className="grid md:grid-cols-3 gap-6 mb-12">
              <Card>
                <CardHeader className="text-center">
                  <Package className="h-12 w-12 text-indigo-600 dark:text-indigo-400 mx-auto mb-4" />
                  <h3 className="text-xl font-bold text-zinc-900 dark:text-white mb-2">
                    Produtos Selecionados
                  </h3>
                  <p className="text-zinc-600 dark:text-zinc-400">
                    Apenas produtos de alta qualidade
                  </p>
                </CardHeader>
              </Card>

              <Card>
                <CardHeader className="text-center">
                  <Truck className="h-12 w-12 text-indigo-600 dark:text-indigo-400 mx-auto mb-4" />
                  <h3 className="text-xl font-bold text-zinc-900 dark:text-white mb-2">
                    Entrega Rápida
                  </h3>
                  <p className="text-zinc-600 dark:text-zinc-400">
                    Enviamos para todo o Brasil
                  </p>
                </CardHeader>
              </Card>

              <Card>
                <CardHeader className="text-center">
                  <Shield className="h-12 w-12 text-indigo-600 dark:text-indigo-400 mx-auto mb-4" />
                  <h3 className="text-xl font-bold text-zinc-900 dark:text-white mb-2">
                    Garantia de Qualidade
                  </h3>
                  <p className="text-zinc-600 dark:text-zinc-400">
                    Produtos testados e aprovados
                  </p>
                </CardHeader>
              </Card>
            </div>

            <div className="text-center">
              <p className="text-zinc-600 dark:text-zinc-400 mb-6">
                Em breve, nossa loja estará disponível com produtos selecionados.
              </p>
              <Button variant="gradient" size="lg" asChild>
                <a href="/#contato">Entre em Contato</a>
              </Button>
            </div>
          </Container>
        </Section>
    </div>
  );
}

