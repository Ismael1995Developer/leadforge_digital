import { Container } from "@/components/ui/Container";
import { Section } from "@/components/ui/Section";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { BookOpen, Video, Download, Award } from "lucide-react";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Produtos Digitais | Cursos e Materiais",
  description: "Explore nossa seleção de produtos digitais: cursos, e-books, templates e muito mais.",
  openGraph: {
    title: "Produtos Digitais | Cursos e Materiais",
    description: "Explore nossa seleção de produtos digitais.",
  },
};

export default function ProdutosDigitaisPage() {
  return (
    <div className="min-h-screen bg-zinc-900">
        <Section className="pt-32 !bg-transparent dark:!bg-transparent">
          <Container>
            <div className="text-center mb-16">
              <BookOpen className="h-16 w-16 text-purple-600 dark:text-purple-400 mx-auto mb-6" />
              <h1 className="text-4xl sm:text-5xl font-bold text-zinc-900 dark:text-white mb-6">
                Produtos Digitais
              </h1>
              <p className="text-xl text-zinc-600 dark:text-zinc-400 max-w-3xl mx-auto">
                Cursos, e-books, templates e materiais digitais para impulsionar seus conhecimentos.
              </p>
            </div>

            <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-6 mb-12">
              <Card hover>
                <CardHeader className="text-center">
                  <Video className="h-12 w-12 text-purple-600 dark:text-purple-400 mx-auto mb-4" />
                  <h3 className="text-lg font-bold text-zinc-900 dark:text-white mb-2">
                    Cursos Online
                  </h3>
                  <p className="text-sm text-zinc-600 dark:text-zinc-400">
                    Aprenda com cursos completos
                  </p>
                </CardHeader>
              </Card>

              <Card hover>
                <CardHeader className="text-center">
                  <BookOpen className="h-12 w-12 text-purple-600 dark:text-purple-400 mx-auto mb-4" />
                  <h3 className="text-lg font-bold text-zinc-900 dark:text-white mb-2">
                    E-books
                  </h3>
                  <p className="text-sm text-zinc-600 dark:text-zinc-400">
                    Materiais em PDF para download
                  </p>
                </CardHeader>
              </Card>

              <Card hover>
                <CardHeader className="text-center">
                  <Download className="h-12 w-12 text-purple-600 dark:text-purple-400 mx-auto mb-4" />
                  <h3 className="text-lg font-bold text-zinc-900 dark:text-white mb-2">
                    Templates
                  </h3>
                  <p className="text-sm text-zinc-600 dark:text-zinc-400">
                    Templates prontos para usar
                  </p>
                </CardHeader>
              </Card>

              <Card hover>
                <CardHeader className="text-center">
                  <Award className="h-12 w-12 text-purple-600 dark:text-purple-400 mx-auto mb-4" />
                  <h3 className="text-lg font-bold text-zinc-900 dark:text-white mb-2">
                    Certificados
                  </h3>
                  <p className="text-sm text-zinc-600 dark:text-zinc-400">
                    Certificados de conclusão
                  </p>
                </CardHeader>
              </Card>
            </div>

            <div className="text-center">
              <p className="text-zinc-600 dark:text-zinc-400 mb-6">
                Em breve, nossa seleção de produtos digitais estará disponível com integração Hotmart.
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

