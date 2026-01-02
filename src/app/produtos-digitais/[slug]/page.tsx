import { Container } from "@/components/ui/Container";
import { Section } from "@/components/ui/Section";
import { Card, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { BookOpen, ShoppingCart } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

interface PageProps {
  params: Promise<{ slug: string }>;
}

// Esta função será implementada quando houver integração com Hotmart
async function getProduct(slug: string) {
  // TODO: Buscar produto do Hotmart
  return null;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  // TODO: Buscar metadata do produto
  return {
    title: `Produto Digital ${slug} | Produtos Digitais`,
    description: `Confira os detalhes do produto digital ${slug}`,
  };
}

export default async function ProdutoDigitalPage({ params }: PageProps) {
  const { slug } = await params;
  const product = await getProduct(slug);

  if (!product) {
    notFound();
  }

  return (
    <div className="min-h-screen">
        <Section className="pt-32">
          <Container>
            <div className="max-w-4xl mx-auto">
              <Card>
                <CardContent className="p-8">
                  <div className="text-center">
                    <BookOpen className="h-16 w-16 text-purple-600 dark:text-purple-400 mx-auto mb-4" />
                    <h1 className="text-3xl font-bold text-zinc-900 dark:text-white mb-4">
                      Produto Digital: {slug}
                    </h1>
                    <p className="text-zinc-600 dark:text-zinc-400 mb-6">
                      Em breve, esta página exibirá os detalhes do produto digital com integração Hotmart.
                    </p>
                    <Button variant="primary" asChild>
                      <a href="/produtos-digitais">
                        <ShoppingCart className="h-4 w-4 mr-2" />
                        Voltar para Produtos Digitais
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

