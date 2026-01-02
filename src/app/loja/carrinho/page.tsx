import { Container } from "@/components/ui/Container";
import { Section } from "@/components/ui/Section";
import { Card, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { ShoppingCart } from "lucide-react";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Carrinho | Loja",
  description: "Revise seus produtos antes de finalizar a compra.",
  robots: "noindex, nofollow", // Carrinho não deve ser indexado
};

export default function CarrinhoPage() {
  return (
    <div className="min-h-screen">
        <Section className="pt-32">
          <Container>
            <div className="max-w-4xl mx-auto">
              <div className="text-center mb-8">
                <ShoppingCart className="h-16 w-16 text-indigo-600 dark:text-indigo-400 mx-auto mb-4" />
                <h1 className="text-3xl font-bold text-zinc-900 dark:text-white mb-4">
                  Carrinho de Compras
                </h1>
              </div>

              <Card>
                <CardContent className="p-8">
                  <div className="text-center">
                    <p className="text-zinc-600 dark:text-zinc-400 mb-6">
                      Em breve, o carrinho estará disponível com integração WooCommerce.
                    </p>
                    <Button variant="primary" asChild>
                      <a href="/loja">
                        Continuar Comprando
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

