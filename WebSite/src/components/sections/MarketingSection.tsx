import { Container } from "@frontend/components/ui/Container";
import { Section } from "@frontend/components/ui/Section";
import { Card, CardContent, CardHeader } from "@frontend/components/ui/Card";
import { LeadCtaButton } from "../shared/LeadCtaButton";
import { services } from "../../content/services";
import {
  Check,
  Target,
  Users,
  BarChart3,
  FileText,
  Megaphone,
  Search,
  ArrowRight,
} from "lucide-react";

const processSteps = [
  {
    icon: Users,
    title: "Análise de Público-Alvo",
    description:
      "Identificamos seu público ideal através de pesquisas, personas e análise de mercado",
    color: "from-orange-500 to-orange-400",
  },
  {
    icon: BarChart3,
    title: "Análise de Comportamento",
    description:
      "Monitoramos métricas, padrões de navegação e comportamento do usuário para otimizar conversões",
    color: "from-cyan-500 to-navy-700",
  },
  {
    icon: FileText,
    title: "Formulários de Captura",
    description:
      "Criamos formulários otimizados para captura de leads com alta taxa de conversão",
    color: "from-navy-600 to-cyan-500",
  },
  {
    icon: Megaphone,
    title: "Campanhas Facebook/Instagram",
    description:
      "Desenvolvemos e gerenciamos campanhas estratégicas no Facebook e Instagram",
    color: "from-orange-400 to-orange-600",
  },
  {
    icon: Search,
    title: "Otimização Google Ads",
    description:
      "Criamos campanhas inteligentes no Google Ads com foco em ROI e conversões",
    color: "from-cyan-500 to-orange-500",
  },
];

export function MarketingSection() {
  return (
    <Section id="solucoes" background="dark">
      <Container>
        <div className="mb-16 text-center">
          <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-orange-400/30 bg-orange-400/10 px-4 py-2">
            <Target className="h-4 w-4 text-orange-400" />
            <span className="text-sm font-semibold text-orange-400">
              Gestão de Tráfego Pago
            </span>
          </div>
          <h2 className="mb-4 text-3xl font-bold text-white sm:text-4xl">
            Google Ads & Meta Ads com foco em{" "}
            <span className="bg-gradient-to-r from-orange-400 to-orange-300 bg-clip-text text-transparent">
              leads qualificados
            </span>
          </h2>
          <p className="mx-auto max-w-3xl text-xl text-navy-100/70">
            Campanhas digitais gerenciadas com estratégia, dados e otimização
            contínua para gerar contatos que convertem em clientes reais.
          </p>
        </div>

        <div className="mb-20">
          <h3 className="mb-8 text-center text-2xl font-bold text-white">
            Como Gerenciamos Suas Campanhas
          </h3>
          <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-5">
            {processSteps.map((step, index) => {
              const Icon = step.icon;
              return (
                <Card
                  key={index}
                  className="group relative overflow-hidden border-white/10 bg-white/5 backdrop-blur-xl transition-all duration-300 hover:scale-105 hover:border-orange-400/50 hover:bg-white/10"
                >
                  <CardContent className="p-6 text-center">
                    <div
                      className={`inline-flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br ${step.color} mb-4 transition-transform duration-300 group-hover:scale-110`}
                    >
                      <Icon className="h-8 w-8 text-white" />
                    </div>
                    <h4 className="mb-2 text-lg font-bold text-white">
                      {step.title}
                    </h4>
                    <p className="text-sm text-navy-100/70">
                      {step.description}
                    </p>
                    <div className="mt-4 text-2xl font-bold text-orange-400">
                      {index + 1}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </div>

        <div className="grid gap-8 md:grid-cols-2">
          {services.marketing.map((service) => (
            <Card
              key={service.slug}
              hover
              className="group relative flex h-full flex-col border-2 border-orange-500/30 bg-white/5 backdrop-blur-xl transition-all duration-300 hover:border-orange-400/70 hover:bg-white/10"
            >
              <CardHeader className="pb-4 text-center">
                <h3 className="mb-2 text-xl font-bold text-white">
                  {service.titulo}
                </h3>
                <p className="text-sm text-navy-100/70">{service.descricao}</p>
              </CardHeader>

              <CardContent className="flex flex-grow flex-col pt-0">
                <ul className="mb-6 flex-grow space-y-3">
                  {service.features.map((feature, index) => (
                    <li key={index} className="flex items-start space-x-3">
                      <Check className="mt-0.5 h-5 w-5 flex-shrink-0 text-orange-400" />
                      <span className="text-sm text-navy-100/80">
                        {feature}
                      </span>
                    </li>
                  ))}
                </ul>

                <div className="mt-auto">
                  <LeadCtaButton
                    origin={`MarketingSection:${service.titulo ?? service.slug ?? "servico"}`}
                    className="group/btn inline-flex w-full items-center justify-center rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-4 py-2 text-sm font-semibold text-white shadow-lg transition-all duration-300 hover:shadow-xl"
                  >
                    Solicitar proposta
                    <ArrowRight className="ml-2 h-4 w-4 transition-transform duration-300 group-hover/btn:translate-x-1" />
                  </LeadCtaButton>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      </Container>
    </Section>
  );
}
