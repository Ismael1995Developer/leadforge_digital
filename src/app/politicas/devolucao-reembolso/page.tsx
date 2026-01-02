import {
  RefreshCw,
  Mail,
  Phone,
  Package,
  AlertCircle,
  CheckCircle,
} from "lucide-react";

export default function PoliticaDevolucaoReembolso() {
  return (
    <>
      <div className="max-w-4xl mx-auto">
        {/* Header */}
        <div className="text-center mb-12">
          <div className="inline-flex items-center justify-center w-16 h-16 bg-orange-100 dark:bg-orange-900 rounded-2xl mb-6">
            <RefreshCw className="h-8 w-8 text-orange-600 dark:text-orange-400" />
          </div>
          <h1 className="text-4xl font-bold text-zinc-900 dark:text-white mb-4">
            Política de Devolução e Reembolso
          </h1>
          <p className="text-lg text-zinc-600 dark:text-zinc-400">
            Última atualização: {new Date().toLocaleDateString("pt-BR")}
          </p>
        </div>

        {/* Content */}
        <div className="prose prose-lg max-w-none dark:prose-invert">
          {/* Resumo Executivo */}
          <div className="bg-blue-50 dark:bg-blue-900/20 p-6 rounded-lg mb-8 border-l-4 border-blue-400">
            <div className="flex items-start gap-3">
              <CheckCircle className="h-6 w-6 text-blue-600 dark:text-blue-400 flex-shrink-0 mt-1" />
              <div>
                <h2 className="text-xl font-semibold text-blue-800 dark:text-blue-200 mb-2">
                  Resumo da Política
                </h2>
                <ul className="list-disc pl-6 text-blue-700 dark:text-blue-300 space-y-1">
                  <li>
                    Período de devolução: <strong>14 dias após a compra</strong>
                  </li>
                  <li>
                    Devoluções são <strong>gratuitas</strong>
                  </li>
                  <li>
                    Etiqueta de remessa fornecida{" "}
                    <strong>automaticamente</strong>
                  </li>
                  <li>
                    Reembolsos processados após recebimento e análise do
                    produto/serviço
                  </li>
                </ul>
              </div>
            </div>
          </div>

          {/* Período de Devolução */}
          <section className="mb-8">
            <h2 className="text-2xl font-semibold text-zinc-900 dark:text-white mb-4 flex items-center gap-2">
              <Package className="h-6 w-6 text-orange-600 dark:text-orange-400" />
              1. Período de Devolução, Reembolso ou Trocas
            </h2>
            <div className="bg-gray-50 dark:bg-gray-800 p-6 rounded-lg mb-4">
              <p className="text-zinc-700 dark:text-zinc-300 mb-4">
                Você tem <strong>14 dias corridos</strong> após a data de compra
                para solicitar devolução, reembolso ou troca de produtos ou
                serviços adquiridos em nossa plataforma.
              </p>
              <div className="bg-white dark:bg-gray-700 p-4 rounded-lg border border-gray-200 dark:border-gray-600">
                <div className="flex items-center gap-3 mb-2">
                  <div className="w-12 h-12 bg-orange-100 dark:bg-orange-900 rounded-lg flex items-center justify-center">
                    <span className="text-2xl font-bold text-orange-600 dark:text-orange-400">
                      14
                    </span>
                  </div>
                  <div>
                    <p className="font-semibold text-zinc-900 dark:text-white">
                      dias após a compra
                    </p>
                    <p className="text-sm text-zinc-600 dark:text-zinc-400">
                      gratuitamente
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Condições para Devolução */}
          <section className="mb-8">
            <h2 className="text-2xl font-semibold text-zinc-900 dark:text-white mb-4">
              2. Condições para Devolução
            </h2>
            <p className="text-zinc-700 dark:text-zinc-300 mb-4">
              Para que sua solicitação de devolução seja aceita, é necessário
              que:
            </p>
            <ul className="list-disc pl-6 mb-4 text-zinc-700 dark:text-zinc-300 space-y-2">
              <li>
                A solicitação seja feita dentro do prazo de 14 dias corridos
                após a compra
              </li>
              <li>
                O produto/serviço esteja nas mesmas condições em que foi
                entregue
              </li>
              <li>
                Não tenha sido utilizado de forma que comprometa sua revenda ou
                reutilização
              </li>
              <li>
                Esteja acompanhado de todos os acessórios, manuais e embalagens
                originais (quando aplicável)
              </li>
              <li>A nota fiscal ou comprovante de compra esteja disponível</li>
            </ul>
          </section>

          {/* Exceções */}
          <section className="mb-8">
            <h2 className="text-2xl font-semibold text-zinc-900 dark:text-white mb-4 flex items-center gap-2">
              <AlertCircle className="h-6 w-6 text-amber-600 dark:text-amber-400" />
              3. Exceções e Restrições
            </h2>
            <div className="bg-amber-50 dark:bg-amber-900/20 p-6 rounded-lg border-l-4 border-amber-400">
              <p className="text-amber-800 dark:text-amber-200 font-semibold mb-3">
                Alguns itens podem estar sujeitos a exceções:
              </p>
              <ul className="list-disc pl-6 text-amber-700 dark:text-amber-300 space-y-2">
                <li>
                  <strong>Serviços personalizados:</strong> Serviços de
                  desenvolvimento web, criação de sites e projetos
                  personalizados podem ter políticas específicas conforme o
                  contrato firmado
                </li>
                <li>
                  <strong>Serviços já iniciados:</strong> Serviços que já foram
                  iniciados ou parcialmente executados podem não ser elegíveis
                  para reembolso total
                </li>
                <li>
                  <strong>Produtos digitais:</strong> Produtos digitais baixados
                  ou acessados podem ter restrições de devolução
                </li>
                <li>
                  <strong>Serviços de hospedagem e manutenção:</strong> Serviços
                  mensais recorrentes podem ter políticas específicas conforme o
                  período contratado
                </li>
              </ul>
            </div>
          </section>

          {/* Processo de Devolução */}
          <section className="mb-8">
            <h2 className="text-2xl font-semibold text-zinc-900 dark:text-white mb-4">
              4. Como Solicitar Devolução ou Reembolso
            </h2>
            <div className="bg-gray-50 dark:bg-gray-800 p-6 rounded-lg mb-4">
              <p className="text-zinc-700 dark:text-zinc-300 mb-4">
                Para solicitar uma devolução ou reembolso, siga estes passos:
              </p>
              <ol className="list-decimal pl-6 space-y-3 text-zinc-700 dark:text-zinc-300">
                <li>
                  <strong>Entre em contato:</strong> Envie um e-mail para{" "}
                  <a
                    href="mailto:ismael1995internacional@gmail.com"
                    className="text-orange-600 dark:text-orange-400 hover:underline"
                  >
                    ismael1995internacional@gmail.com
                  </a>{" "}
                  ou via WhatsApp informando o número do pedido e motivo da
                  devolução
                </li>
                <li>
                  <strong>Aguarde a aprovação:</strong> Nossa equipe analisará
                  sua solicitação e enviará as instruções de devolução
                </li>
                <li>
                  <strong>Receba a etiqueta de remessa:</strong> Forneceremos
                  automaticamente a etiqueta de remessa para devolução gratuita
                </li>
                <li>
                  <strong>Envie o produto:</strong> Utilize a etiqueta fornecida
                  para enviar o produto de volta
                </li>
                <li>
                  <strong>Aguarde o processamento:</strong> Após recebermos e
                  analisarmos o produto, processaremos o reembolso
                </li>
              </ol>
            </div>
          </section>

          {/* Logística de Devolução */}
          <section className="mb-8">
            <h2 className="text-2xl font-semibold text-zinc-900 dark:text-white mb-4">
              5. Logística de Devolução
            </h2>
            <div className="bg-green-50 dark:bg-green-900/20 p-6 rounded-lg border-l-4 border-green-400">
              <div className="flex items-start gap-3 mb-3">
                <CheckCircle className="h-6 w-6 text-green-600 dark:text-green-400 flex-shrink-0 mt-1" />
                <div>
                  <h3 className="text-lg font-semibold text-green-800 dark:text-green-200 mb-2">
                    Etiqueta de Remessa Automática
                  </h3>
                  <p className="text-green-700 dark:text-green-300">
                    Fornecemos automaticamente a etiqueta de remessa de
                    devolução instantânea. O custo do frete de devolução é{" "}
                    <strong>gratuito</strong> para o cliente, desde que a
                    devolução seja solicitada dentro do prazo de 14 dias e
                    atenda às condições estabelecidas nesta política.
                  </p>
                </div>
              </div>
            </div>
            <div className="mt-4 bg-gray-50 dark:bg-gray-800 p-4 rounded-lg">
              <p className="text-zinc-700 dark:text-zinc-300">
                <strong>Devoluções na loja física:</strong> Atualmente, não
                possuímos unidade física para recebimento de devoluções. Todas
                as devoluções devem ser feitas através do processo de envio com
                a etiqueta fornecida.
              </p>
            </div>
          </section>

          {/* Processamento de Reembolso */}
          <section className="mb-8">
            <h2 className="text-2xl font-semibold text-zinc-900 dark:text-white mb-4">
              6. Processamento de Reembolso
            </h2>
            <div className="bg-gray-50 dark:bg-gray-800 p-6 rounded-lg">
              <h3 className="text-lg font-semibold text-zinc-900 dark:text-white mb-3">
                6.1 Prazo de Processamento
              </h3>
              <ul className="list-disc pl-6 mb-4 text-zinc-700 dark:text-zinc-300 space-y-2">
                <li>
                  Após recebermos o produto/serviço devolvido, analisaremos em
                  até <strong>5 dias úteis</strong>
                </li>
                <li>
                  O reembolso será processado em até{" "}
                  <strong>10 dias úteis</strong> após a aprovação
                </li>
                <li>
                  O valor será creditado na mesma forma de pagamento utilizada
                  na compra original
                </li>
                <li>
                  Para pagamentos com cartão de crédito, o crédito aparecerá na
                  fatura seguinte
                </li>
              </ul>

              <h3 className="text-lg font-semibold text-zinc-900 dark:text-white mb-3 mt-6">
                6.2 Valor do Reembolso
              </h3>
              <ul className="list-disc pl-6 mb-4 text-zinc-700 dark:text-zinc-300 space-y-2">
                <li>
                  O reembolso será do <strong>valor total pago</strong>,
                  incluindo impostos
                </li>
                <li>
                  Não haverá cobrança de taxas de devolução ou processamento
                </li>
                <li>
                  Em caso de serviços parcialmente executados, o reembolso será
                  proporcional
                </li>
              </ul>
            </div>
          </section>

          {/* Trocas */}
          <section className="mb-8">
            <h2 className="text-2xl font-semibold text-zinc-900 dark:text-white mb-4">
              7. Política de Trocas
            </h2>
            <div className="bg-gray-50 dark:bg-gray-800 p-6 rounded-lg">
              <p className="text-zinc-700 dark:text-zinc-300 mb-4">
                <strong>Trocas são aceitas</strong> dentro do mesmo prazo de 14
                dias após a compra, desde que o produto/serviço atenda às
                condições de devolução estabelecidas.
              </p>
              <p className="text-zinc-700 dark:text-zinc-300">
                Para solicitar uma troca, entre em contato conosco através dos
                canais indicados na seção de contato. Avaliaremos a
                disponibilidade do produto/serviço desejado e processaremos a
                troca conforme disponibilidade.
              </p>
            </div>
          </section>

          {/* Mensagem Personalizada */}
          <section className="mb-8">
            <h2 className="text-2xl font-semibold text-zinc-900 dark:text-white mb-4">
              8. Informações Adicionais
            </h2>
            <div className="bg-blue-50 dark:bg-blue-900/20 p-6 rounded-lg border-l-4 border-blue-400">
              <h3 className="text-lg font-semibold text-blue-800 dark:text-blue-200 mb-3">
                Observações Importantes
              </h3>
              <ul className="list-disc pl-6 text-blue-700 dark:text-blue-300 space-y-2">
                <li>
                  <strong>Atrasos esperados:</strong> Em períodos de alta
                  demanda ou feriados, pode haver atrasos no processamento de
                  devoluções e reembolsos. Mantenhamo-nos em contato para
                  atualizações.
                </li>
                <li>
                  <strong>Restrições regionais:</strong> Alguns produtos ou
                  serviços podem ter restrições de devolução dependendo da
                  região de entrega. Consulte-nos para mais informações.
                </li>
                <li>
                  <strong>Serviços personalizados:</strong> Para serviços de
                  desenvolvimento web, criação de sites e projetos
                  personalizados, as condições de reembolso serão definidas no
                  contrato específico de cada projeto.
                </li>
              </ul>
            </div>
          </section>

          {/* Conformidade Legal */}
          <section className="mb-8">
            <h2 className="text-2xl font-semibold text-zinc-900 dark:text-white mb-4">
              9. Conformidade Legal
            </h2>
            <div className="bg-amber-50 dark:bg-amber-900/20 p-6 rounded-lg border-l-4 border-amber-400">
              <div className="flex items-start gap-3">
                <AlertCircle className="h-6 w-6 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-1" />
                <div>
                  <p className="text-amber-800 dark:text-amber-200 mb-3">
                    <strong>Importante:</strong> Esta política de devoluções e
                    reembolsos está em conformidade com a legislação brasileira
                    vigente, incluindo o Código de Defesa do Consumidor (CDC).
                  </p>
                  <p className="text-amber-700 dark:text-amber-300">
                    Você terá de garantir que suas políticas de devoluções e
                    reembolsos estejam em conformidade com a legislação em
                    vigor. Em especial, você pode ter obrigação legal de
                    oferecer aos clientes direitos e garantias adicionais
                    conforme a legislação aplicável ao seu negócio.
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* Contato */}
          <section className="mb-8">
            <h2 className="text-2xl font-semibold text-zinc-900 dark:text-white mb-4">
              10. Dúvidas e Contato
            </h2>
            <div className="bg-orange-50 dark:bg-orange-900/20 p-6 rounded-lg">
              <p className="text-zinc-700 dark:text-zinc-300 mb-4">
                Para esclarecer dúvidas sobre esta política ou solicitar
                devolução/reembolso, entre em contato conosco:
              </p>
              <div className="space-y-3">
                <div className="flex items-center gap-3">
                  <Mail className="h-5 w-5 text-orange-600 dark:text-orange-400" />
                  <div>
                    <p className="font-semibold text-zinc-900 dark:text-white">
                      E-mail
                    </p>
                    <a
                      href="mailto:ismael1995internacional@gmail.com"
                      className="text-orange-600 dark:text-orange-400 hover:underline"
                    >
                      ismael1995internacional@gmail.com
                    </a>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <Phone className="h-5 w-5 text-orange-600 dark:text-orange-400" />
                  <div>
                    <p className="font-semibold text-zinc-900 dark:text-white">
                      WhatsApp
                    </p>
                    <a
                      href="https://wa.me/5554999961487"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-orange-600 dark:text-orange-400 hover:underline"
                    >
                      (55) 54 99996-1487
                    </a>
                  </div>
                </div>
              </div>
              <p className="text-sm text-zinc-600 dark:text-zinc-400 mt-4">
                Horário de atendimento: Segunda a Sexta, das 9h às 18h (horário
                de Brasília)
              </p>
            </div>
          </section>
        </div>
      </div>
    </>
  );
}
