"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Container } from "@/components/ui/Container";
import { Section } from "@/components/ui/Section";
import { Card, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { CheckCircle, Home, FileText } from "lucide-react";
import Link from "next/link";

export default function CheckoutSuccessPage() {
  const searchParams = useSearchParams();
  const sessionId = searchParams.get("session_id");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Limpar carrinho após compra bem-sucedida
    if (typeof window !== "undefined") {
      localStorage.removeItem("checkoutCart");
      setLoading(false);
    }
  }, []);

  return (
    <div className="min-h-screen">
        <Section className="pt-32 pb-16">
          <Container>
            <div className="max-w-2xl mx-auto text-center">
              <Card>
                <CardContent className="p-12">
                  <div className="flex justify-center mb-6">
                    <div className="w-20 h-20 bg-green-100 dark:bg-green-900 rounded-full flex items-center justify-center">
                      <CheckCircle className="h-12 w-12 text-green-600 dark:text-green-400" />
                    </div>
                  </div>

                  <h1 className="text-3xl sm:text-4xl font-bold text-zinc-900 dark:text-white mb-4">
                    Pagamento Confirmado!
                  </h1>

                  <p className="text-lg text-zinc-600 dark:text-zinc-400 mb-8">
                    Obrigado pela sua compra. Seu pedido foi processado com sucesso.
                  </p>

                  {sessionId && (
                    <div className="mb-8 p-4 bg-zinc-50 dark:bg-zinc-900 rounded-lg">
                      <p className="text-sm text-zinc-600 dark:text-zinc-400 mb-2">
                        ID da Sessão:
                      </p>
                      <p className="text-sm font-mono text-zinc-900 dark:text-white break-all">
                        {sessionId}
                      </p>
                    </div>
                  )}

                  <div className="space-y-4">
                    <p className="text-zinc-600 dark:text-zinc-400">
                      Você receberá um e-mail de confirmação em breve com os detalhes do seu pedido.
                    </p>

                    <div className="flex flex-col sm:flex-row gap-4 justify-center mt-8">
                      <Button variant="gradient" size="lg" asChild>
                        <Link href="/">
                          <Home className="h-5 w-5 mr-2" />
                          Voltar ao Início
                        </Link>
                      </Button>

                      <Button variant="outline" size="lg" asChild>
                        <Link href="/projetos">
                          <FileText className="h-5 w-5 mr-2" />
                          Ver Meus Projetos
                        </Link>
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>
          </Container>
        </Section>
    </div>
  );
}

