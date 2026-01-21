import { Container } from "@/components/ui/Container";
import { Section } from "@/components/ui/Section";
import { Card, CardContent } from "@/components/ui/Card";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Política de Reembolso e Devoluções | Loja",
  description: "Política de reembolso e devoluções de produtos",
};

export default function PoliticaDevolucaoPage() {
  return (
    <div className="min-h-screen bg-white">
      <Section className="pt-24 !bg-transparent pb-20">
        <Container>
          <div className="max-w-4xl mx-auto">
            <h1 className="text-3xl font-bold text-zinc-900 mb-8">
              Política de Reembolso e Devoluções
            </h1>

            <Card>
              <CardContent className="p-8 prose max-w-none">
                <p className="text-zinc-600 mb-4">
                  <strong>Última atualização:</strong>{" "}
                  {new Date().toLocaleDateString("pt-BR")}
                </p>

                <h2 className="text-2xl font-bold text-zinc-900 mt-8 mb-4">
                  1. Prazo para Devolução
                </h2>
                <p className="text-zinc-700 mb-4">
                  Você tem até 7 (sete) dias corridos, a contar da data de
                  recebimento do produto, para solicitar a devolução ou
                  reembolso, conforme o Código de Defesa do Consumidor.
                </p>

                <h2 className="text-2xl font-bold text-zinc-900 mt-8 mb-4">
                  2. Condições para Devolução
                </h2>
                <p className="text-zinc-700 mb-4">
                  O produto deve estar em sua embalagem original, sem uso, com
                  todos os acessórios e manuais. Produtos personalizados ou sob
                  medida não podem ser devolvidos.
                </p>

                <h2 className="text-2xl font-bold text-zinc-900 mt-8 mb-4">
                  3. Processo de Devolução
                </h2>
                <p className="text-zinc-700 mb-4">
                  Para solicitar a devolução, entre em contato conosco através
                  do email ou telefone. Após a aprovação, enviaremos as
                  instruções para o envio do produto.
                </p>

                <h2 className="text-2xl font-bold text-zinc-900 mt-8 mb-4">
                  4. Reembolso
                </h2>
                <p className="text-zinc-700 mb-4">
                  O reembolso será processado no mesmo método de pagamento
                  utilizado na compra, em até 14 dias úteis após o recebimento e
                  análise do produto devolvido.
                </p>

                <h2 className="text-2xl font-bold text-zinc-900 mt-8 mb-4">
                  5. Custos de Devolução
                </h2>
                <p className="text-zinc-700 mb-4">
                  Se a devolução for por arrependimento, os custos de frete de
                  retorno serão por conta do cliente. Se houver defeito ou erro
                  nosso, assumimos todos os custos.
                </p>

                <h2 className="text-2xl font-bold text-zinc-900 mt-8 mb-4">
                  6. Contato
                </h2>
                <p className="text-zinc-700">
                  Para solicitar devolução ou reembolso, entre em contato:{" "}
                  <a
                    href="mailto:contato@ismaelcode.dev.br"
                    className="text-orange-600 hover:underline"
                  >
                    contato@ismaelcode.dev.br
                  </a>
                </p>
              </CardContent>
            </Card>
          </div>
        </Container>
      </Section>
    </div>
  );
}
