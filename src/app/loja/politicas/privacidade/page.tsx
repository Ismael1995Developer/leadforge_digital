import { Container } from "@/components/ui/Container";
import { Section } from "@/components/ui/Section";
import { Card, CardContent } from "@/components/ui/Card";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Política de Privacidade | Loja",
  description: "Política de privacidade e proteção de dados",
};

export default function PoliticaPrivacidadePage() {
  return (
    <div className="min-h-screen bg-white">
      <Section className="pt-24 !bg-transparent pb-20">
        <Container>
          <div className="max-w-4xl mx-auto">
            <h1 className="text-3xl font-bold text-zinc-900 mb-8">
              Política de Privacidade
            </h1>

            <Card>
              <CardContent className="p-8 prose max-w-none">
                <p className="text-zinc-600 mb-4">
                  <strong>Última atualização:</strong>{" "}
                  {new Date().toLocaleDateString("pt-BR")}
                </p>

                <h2 className="text-2xl font-bold text-zinc-900 mt-8 mb-4">
                  1. Informações que Coletamos
                </h2>
                <p className="text-zinc-700 mb-4">
                  Coletamos informações que você nos fornece diretamente,
                  incluindo nome, email, telefone e endereço quando você faz uma
                  compra.
                </p>

                <h2 className="text-2xl font-bold text-zinc-900 mt-8 mb-4">
                  2. Como Usamos suas Informações
                </h2>
                <p className="text-zinc-700 mb-4">
                  Utilizamos suas informações para processar pedidos, enviar
                  atualizações sobre pedidos, responder a suas solicitações e
                  melhorar nossos serviços.
                </p>

                <h2 className="text-2xl font-bold text-zinc-900 mt-8 mb-4">
                  3. Proteção de Dados
                </h2>
                <p className="text-zinc-700 mb-4">
                  Implementamos medidas de segurança para proteger suas
                  informações pessoais contra acesso não autorizado, alteração,
                  divulgação ou destruição.
                </p>

                <h2 className="text-2xl font-bold text-zinc-900 mt-8 mb-4">
                  4. Seus Direitos (LGPD)
                </h2>
                <p className="text-zinc-700 mb-4">
                  Você tem o direito de acessar, corrigir, excluir ou portar
                  seus dados pessoais. Para exercer esses direitos, entre em
                  contato conosco.
                </p>

                <h2 className="text-2xl font-bold text-zinc-900 mt-8 mb-4">
                  5. Contato
                </h2>
                <p className="text-zinc-700">
                  Para questões sobre privacidade, entre em contato através do
                  email:{" "}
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
