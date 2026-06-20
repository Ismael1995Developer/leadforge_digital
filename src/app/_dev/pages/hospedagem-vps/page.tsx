import { Container } from "../../../../components/ui/Container";
import { Section } from "../../../../components/ui/Section";
import { Card, CardContent, CardHeader } from "../../../../components/ui/Card";
import { Button } from "../../../../components/ui/Button";
import { Check, Zap, Shield, TrendingUp, Sparkles } from "lucide-react";
import Link from "next/link";

export default function HospedagemVPSPage() {
  return (
    <div className="min-h-screen">
      {/* Hero Section */}
      <Section className="pt-32 pb-16 bg-gradient-to-br from-indigo-600 via-purple-600 to-blue-600 text-white">
        <Container>
          <div className="max-w-4xl mx-auto text-center">
            <h1 className="text-4xl sm:text-5xl lg:text-6xl font-bold mb-6">
              Hospedagem VPS com Docker
            </h1>
            <p className="text-xl sm:text-2xl text-indigo-100 mb-8 leading-relaxed">
              Infraestrutura de alta performance, segurança e escalabilidade
              para seu site crescer sem limites.
            </p>
            <div className="flex flex-col sm:flex-row gap-4 justify-center">
              <Button
                variant="gradient"
                size="lg"
                className="bg-white text-indigo-600 hover:bg-gray-100"
                asChild
              >
                <a href="#planos">Ver Planos</a>
              </Button>
              <Button
                variant="outline"
                size="lg"
                className="border-white text-white hover:bg-white hover:text-indigo-600"
                asChild
              >
                <a href="#comparativo">Comparar</a>
              </Button>
            </div>
          </div>
        </Container>
      </Section>

      {/* O que é VPS */}
      <Section className="py-16">
        <Container>
          <div className="max-w-4xl mx-auto">
            <h2 className="text-3xl sm:text-4xl font-bold text-zinc-900 dark:text-white mb-8 text-center">
              O que é VPS?
            </h2>
            <div className="prose prose-lg dark:prose-invert max-w-none">
              <p className="text-lg text-zinc-600 dark:text-zinc-400 mb-6">
                VPS (Virtual Private Server) é um servidor virtual dedicado
                dentro de um servidor físico. Ao contrário da hospedagem
                compartilhada, você tem recursos dedicados (CPU, RAM,
                armazenamento) que não são compartilhados com outros sites.
              </p>
              <p className="text-lg text-zinc-600 dark:text-zinc-400">
                Isso significa{" "}
                <strong className="text-zinc-900 dark:text-white">
                  performance superior
                </strong>
                ,
                <strong className="text-zinc-900 dark:text-white">
                  {" "}
                  maior controle
                </strong>{" "}
                e
                <strong className="text-zinc-900 dark:text-white">
                  {" "}
                  escalabilidade
                </strong>{" "}
                para seu negócio crescer.
              </p>
            </div>
          </div>
        </Container>
      </Section>

      {/* Por que Docker */}
      <Section className="py-16 bg-gray-50 dark:bg-gray-900">
        <Container>
          <div className="max-w-4xl mx-auto">
            <h2 className="text-3xl sm:text-4xl font-bold text-zinc-900 dark:text-white mb-8 text-center">
              Por que Docker?
            </h2>
            <div className="grid md:grid-cols-3 gap-6">
              <Card>
                <CardContent className="p-6 text-center">
                  <Zap className="h-12 w-12 text-indigo-600 dark:text-indigo-400 mx-auto mb-4" />
                  <h3 className="text-xl font-bold text-zinc-900 dark:text-white mb-2">
                    Isolamento
                  </h3>
                  <p className="text-zinc-600 dark:text-zinc-400">
                    Cada aplicação roda em seu próprio container, garantindo
                    estabilidade e segurança.
                  </p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-6 text-center">
                  <TrendingUp className="h-12 w-12 text-indigo-600 dark:text-indigo-400 mx-auto mb-4" />
                  <h3 className="text-xl font-bold text-zinc-900 dark:text-white mb-2">
                    Escalabilidade
                  </h3>
                  <p className="text-zinc-600 dark:text-zinc-400">
                    Escale recursos facilmente conforme seu site cresce, sem
                    downtime.
                  </p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-6 text-center">
                  <Shield className="h-12 w-12 text-indigo-600 dark:text-indigo-400 mx-auto mb-4" />
                  <h3 className="text-xl font-bold text-zinc-900 dark:text-white mb-2">
                    Segurança
                  </h3>
                  <p className="text-zinc-600 dark:text-zinc-400">
                    Containers isolados reduzem riscos de segurança e facilitam
                    updates.
                  </p>
                </CardContent>
              </Card>
            </div>
          </div>
        </Container>
      </Section>

      {/* Comparativo */}
      <Section id="comparativo" className="py-16">
        <Container>
          <div className="max-w-5xl mx-auto">
            <h2 className="text-3xl sm:text-4xl font-bold text-zinc-900 dark:text-white mb-12 text-center">
              Hospedagem Comum × Nossa Solução VPS
            </h2>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse">
                <thead>
                  <tr className="bg-indigo-600 text-white">
                    <th className="p-4 text-left border border-indigo-700">
                      Recurso
                    </th>
                    <th className="p-4 text-center border border-indigo-700">
                      Hospedagem Comum
                    </th>
                    <th className="p-4 text-center border border-indigo-700 bg-indigo-700">
                      VPS Docker
                    </th>
                  </tr>
                </thead>
                <tbody className="bg-white dark:bg-zinc-800">
                  <tr>
                    <td className="p-4 border border-zinc-200 dark:border-zinc-700 font-semibold">
                      Performance
                    </td>
                    <td className="p-4 border border-zinc-200 dark:border-zinc-700 text-center">
                      Média
                    </td>
                    <td className="p-4 border border-zinc-200 dark:border-zinc-700 text-center bg-emerald-50 dark:bg-emerald-900/20">
                      <strong className="text-emerald-600 dark:text-emerald-400">
                        Alta
                      </strong>
                    </td>
                  </tr>
                  <tr>
                    <td className="p-4 border border-zinc-200 dark:border-zinc-700 font-semibold">
                      Escalabilidade
                    </td>
                    <td className="p-4 border border-zinc-200 dark:border-zinc-700 text-center">
                      Limitada
                    </td>
                    <td className="p-4 border border-zinc-200 dark:border-zinc-700 text-center bg-emerald-50 dark:bg-emerald-900/20">
                      <strong className="text-emerald-600 dark:text-emerald-400">
                        Total
                      </strong>
                    </td>
                  </tr>
                  <tr>
                    <td className="p-4 border border-zinc-200 dark:border-zinc-700 font-semibold">
                      Suporte
                    </td>
                    <td className="p-4 border border-zinc-200 dark:border-zinc-700 text-center">
                      Genérico
                    </td>
                    <td className="p-4 border border-zinc-200 dark:border-zinc-700 text-center bg-emerald-50 dark:bg-emerald-900/20">
                      <strong className="text-emerald-600 dark:text-emerald-400">
                        Especializado
                      </strong>
                    </td>
                  </tr>
                  <tr>
                    <td className="p-4 border border-zinc-200 dark:border-zinc-700 font-semibold">
                      Controle
                    </td>
                    <td className="p-4 border border-zinc-200 dark:border-zinc-700 text-center">
                      Baixo
                    </td>
                    <td className="p-4 border border-zinc-200 dark:border-zinc-700 text-center bg-emerald-50 dark:bg-emerald-900/20">
                      <strong className="text-emerald-600 dark:text-emerald-400">
                        Total
                      </strong>
                    </td>
                  </tr>
                  <tr>
                    <td className="p-4 border border-zinc-200 dark:border-zinc-700 font-semibold">
                      Backup Automático
                    </td>
                    <td className="p-4 border border-zinc-200 dark:border-zinc-700 text-center">
                      ❌
                    </td>
                    <td className="p-4 border border-zinc-200 dark:border-zinc-700 text-center bg-emerald-50 dark:bg-emerald-900/20">
                      <strong className="text-emerald-600 dark:text-emerald-400">
                        ✅ Diário
                      </strong>
                    </td>
                  </tr>
                  <tr>
                    <td className="p-4 border border-zinc-200 dark:border-zinc-700 font-semibold">
                      Docker/Containers
                    </td>
                    <td className="p-4 border border-zinc-200 dark:border-zinc-700 text-center">
                      ❌
                    </td>
                    <td className="p-4 border border-zinc-200 dark:border-zinc-700 text-center bg-emerald-50 dark:bg-emerald-900/20">
                      <strong className="text-emerald-600 dark:text-emerald-400">
                        ✅ Incluído
                      </strong>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </Container>
      </Section>

      {/* Planos */}
      <Section id="planos" className="py-16 bg-gray-50 dark:bg-gray-900">
        <Container>
          <div className="max-w-6xl mx-auto">
            <h2 className="text-3xl sm:text-4xl font-bold text-zinc-900 dark:text-white mb-12 text-center">
              Planos de Hospedagem VPS
            </h2>
            <div className="grid md:grid-cols-3 gap-8">
              {/* Plano Starter */}
              <Card>
                <CardHeader>
                  <h3 className="text-2xl font-bold text-zinc-900 dark:text-white mb-2">
                    Starter
                  </h3>
                  <div className="text-3xl font-bold text-indigo-600 dark:text-indigo-400 mb-4">
                    R$ 60,00/mês
                  </div>
                  <p className="text-zinc-600 dark:text-zinc-400 text-sm">
                    Ideal para sites pequenos e médios
                  </p>
                </CardHeader>
                <CardContent>
                  <ul className="space-y-3 mb-6">
                    <li className="flex items-start space-x-3">
                      <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                      <span className="text-sm text-zinc-600 dark:text-zinc-400">
                        1 vCPU, 2GB RAM, 40GB SSD
                      </span>
                    </li>
                    <li className="flex items-start space-x-3">
                      <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                      <span className="text-sm text-zinc-600 dark:text-zinc-400">
                        Backup diário automático
                      </span>
                    </li>
                    <li className="flex items-start space-x-3">
                      <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                      <span className="text-sm text-zinc-600 dark:text-zinc-400">
                        SSL/HTTPS configurado
                      </span>
                    </li>
                    <li className="flex items-start space-x-3">
                      <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                      <span className="text-sm text-zinc-600 dark:text-zinc-400">
                        Suporte técnico
                      </span>
                    </li>
                    <li className="flex items-start space-x-3">
                      <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                      <span className="text-sm text-zinc-600 dark:text-zinc-400">
                        Docker incluído
                      </span>
                    </li>
                  </ul>
                  <Button variant="primary" className="w-full" asChild>
                    <Link
                      href={`/servicos-dev/checkout?item=hospedagem-vps-starter&name=${encodeURIComponent("Hospedagem VPS - Starter")}&description=${encodeURIComponent("VPS com Docker - 1 vCPU, 2GB RAM, 40GB SSD - Pagamento Mensal Recorrente")}&price=60&type=hosting&period=mensal`}
                    >
                      <Sparkles className="h-4 w-4 mr-2" />
                      Comprar Agora
                    </Link>
                  </Button>
                </CardContent>
              </Card>

              {/* Plano Business */}
              <Card className="border-2 border-indigo-500 relative">
                <div className="absolute -top-3 left-1/2 transform -translate-x-1/2">
                  <span className="bg-indigo-600 text-white px-4 py-1 rounded-full text-sm font-semibold">
                    Mais Popular
                  </span>
                </div>
                <CardHeader>
                  <h3 className="text-2xl font-bold text-zinc-900 dark:text-white mb-2">
                    Business
                  </h3>
                  <div className="text-3xl font-bold text-indigo-600 dark:text-indigo-400 mb-4">
                    R$ 120,00/mês
                  </div>
                  <p className="text-zinc-600 dark:text-zinc-400 text-sm">
                    Perfeito para e-commerces e sites com alto tráfego
                  </p>
                </CardHeader>
                <CardContent>
                  <ul className="space-y-3 mb-6">
                    <li className="flex items-start space-x-3">
                      <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                      <span className="text-sm text-zinc-600 dark:text-zinc-400">
                        2 vCPU, 4GB RAM, 80GB SSD
                      </span>
                    </li>
                    <li className="flex items-start space-x-3">
                      <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                      <span className="text-sm text-zinc-600 dark:text-zinc-400">
                        Backup diário + restore rápido
                      </span>
                    </li>
                    <li className="flex items-start space-x-3">
                      <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                      <span className="text-sm text-zinc-600 dark:text-zinc-400">
                        SSL/HTTPS + CDN
                      </span>
                    </li>
                    <li className="flex items-start space-x-3">
                      <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                      <span className="text-sm text-zinc-600 dark:text-zinc-400">
                        Suporte prioritário
                      </span>
                    </li>
                    <li className="flex items-start space-x-3">
                      <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                      <span className="text-sm text-zinc-600 dark:text-zinc-400">
                        Monitoramento 24/7
                      </span>
                    </li>
                    <li className="flex items-start space-x-3">
                      <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                      <span className="text-sm text-zinc-600 dark:text-zinc-400">
                        Docker + Kubernetes
                      </span>
                    </li>
                  </ul>
                  <Button variant="gradient" className="w-full" asChild>
                    <Link
                      href={`/servicos-dev/checkout?item=hospedagem-vps-business&name=${encodeURIComponent("Hospedagem VPS - Business")}&description=${encodeURIComponent("VPS com Docker - 2 vCPU, 4GB RAM, 80GB SSD - Pagamento Mensal Recorrente")}&price=120&type=hosting&period=mensal`}
                    >
                      <Sparkles className="h-4 w-4 mr-2" />
                      Comprar Agora
                    </Link>
                  </Button>
                </CardContent>
              </Card>

              {/* Plano Enterprise */}
              <Card>
                <CardHeader>
                  <h3 className="text-2xl font-bold text-zinc-900 dark:text-white mb-2">
                    Enterprise
                  </h3>
                  <div className="text-3xl font-bold text-indigo-600 dark:text-indigo-400 mb-4">
                    R$ 200,00/mês
                  </div>
                  <p className="text-zinc-600 dark:text-zinc-400 text-sm">
                    Para empresas que precisam de máxima performance
                  </p>
                </CardHeader>
                <CardContent>
                  <ul className="space-y-3 mb-6">
                    <li className="flex items-start space-x-3">
                      <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                      <span className="text-sm text-zinc-600 dark:text-zinc-400">
                        4 vCPU, 8GB RAM, 160GB SSD
                      </span>
                    </li>
                    <li className="flex items-start space-x-3">
                      <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                      <span className="text-sm text-zinc-600 dark:text-zinc-400">
                        Backup em múltiplas localizações
                      </span>
                    </li>
                    <li className="flex items-start space-x-3">
                      <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                      <span className="text-sm text-zinc-600 dark:text-zinc-400">
                        SSL/HTTPS + CDN Premium
                      </span>
                    </li>
                    <li className="flex items-start space-x-3">
                      <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                      <span className="text-sm text-zinc-600 dark:text-zinc-400">
                        Suporte VIP 24/7
                      </span>
                    </li>
                    <li className="flex items-start space-x-3">
                      <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                      <span className="text-sm text-zinc-600 dark:text-zinc-400">
                        Monitoramento avançado
                      </span>
                    </li>
                    <li className="flex items-start space-x-3">
                      <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                      <span className="text-sm text-zinc-600 dark:text-zinc-400">
                        Auto-scaling
                      </span>
                    </li>
                  </ul>
                  <Button variant="primary" className="w-full" asChild>
                    <Link
                      href={`/servicos-dev/checkout?item=hospedagem-vps-enterprise&name=${encodeURIComponent("Hospedagem VPS - Enterprise")}&description=${encodeURIComponent("VPS com Docker - 4 vCPU, 8GB RAM, 160GB SSD - Pagamento Mensal Recorrente")}&price=200&type=hosting&period=mensal`}
                    >
                      <Sparkles className="h-4 w-4 mr-2" />
                      Comprar Agora
                    </Link>
                  </Button>
                </CardContent>
              </Card>
            </div>
          </div>
        </Container>
      </Section>

      {/* CTAs Finais */}
      <Section className="py-16">
        <Container>
          <div className="max-w-4xl mx-auto text-center">
            <h2 className="text-3xl sm:text-4xl font-bold text-zinc-900 dark:text-white mb-6">
              Pronto para migrar ou hospedar seu site?
            </h2>
            <p className="text-xl text-zinc-600 dark:text-zinc-400 mb-8">
              Entre em contato e vamos encontrar o melhor plano para seu
              negócio.
            </p>
            <div className="flex flex-col sm:flex-row gap-4 justify-center">
              <Button variant="gradient" size="lg" asChild>
                <a
                  href="https://wa.me/5554999614877?text=Olá! Gostaria de hospedar meu site na VPS Docker."
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <Sparkles className="h-5 w-5 mr-2" />
                  Adquirir Hospedagem
                </a>
              </Button>
              <Button variant="outline" size="lg" asChild>
                <a
                  href="https://wa.me/5554999614877?text=Olá! Gostaria de migrar meu site para a VPS Docker."
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <Sparkles className="h-5 w-5 mr-2" />
                  Migrar e Adquirir
                </a>
              </Button>
            </div>
          </div>
        </Container>
      </Section>
    </div>
  );
}
