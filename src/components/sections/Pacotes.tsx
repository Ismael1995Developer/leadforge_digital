import { Container } from "../../components/ui/Container";
import { Section } from "../../components/ui/Section";
import { Card, CardContent, CardHeader } from "../../components/ui/Card";
import { Badge } from "../../components/ui/Badge";
import { Check, ArrowRight, Star } from "lucide-react";
import { LeadCtaButton } from "../shared/LeadCtaButton";

const pacotes = [
  {
    nome: "Presença Digital",
    resumo: "Para começar a aparecer e atrair com consistência.",
    itens: [
      "Conteúdo e redes sociais",
      "Tráfego básico",
      "Relatório simples",
      "Reunião mensal de acompanhamento",
    ],
    destaque: false,
  },
  {
    nome: "Crescimento Digital",
    resumo: "Para gerar leads e organizar o atendimento.",
    itens: [
      "Marketing mensal",
      "Tráfego com otimização contínua",
      "Atendimento e CRM básico",
      "Automações iniciais",
      "Relatórios de resultado",
    ],
    destaque: true,
  },
  {
    nome: "Operação Digital",
    resumo: "Para escalar com processo e melhoria contínua.",
    itens: [
      "Marketing e tráfego completos",
      "CRM e automação estruturados",
      "Atendimento organizado",
      "Relatórios e dados",
      "Otimização e melhoria contínua",
    ],
    destaque: false,
  },
];

export function Pacotes() {
  return (
    <Section id="pacotes" background="default">
      <Container>
        <div className="mb-16 text-center">
          <h2 className="mb-4 text-3xl font-bold text-zinc-900 dark:text-white sm:text-4xl">
            Pacotes para cada momento do seu negócio
          </h2>
          <p className="mx-auto max-w-3xl text-xl text-zinc-600 dark:text-zinc-400">
            Comece pelo que faz sentido agora e evolua conforme o negócio
            cresce. Cada pacote é ajustado ao seu cenário no diagnóstico.
          </p>
        </div>

        <div className="grid gap-8 lg:grid-cols-3">
          {pacotes.map((p) => (
            <Card
              key={p.nome}
              hover
              className={`relative flex h-full flex-col ${
                p.destaque
                  ? "border-2 border-orange-400 shadow-xl shadow-orange-500/10 dark:border-orange-500"
                  : "border border-zinc-200 dark:border-zinc-800"
              }`}
            >
              {p.destaque && (
                <div className="absolute -top-3 left-1/2 -translate-x-1/2">
                  <Badge className="bg-gradient-to-r from-orange-500 to-orange-400 px-3 py-1 text-xs text-white">
                    <Star className="mr-1 inline h-3 w-3" />
                    Mais escolhido
                  </Badge>
                </div>
              )}
              <CardHeader className="pb-4 text-center">
                <h3 className="text-xl font-bold text-zinc-900 dark:text-white">
                  {p.nome}
                </h3>
                <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
                  {p.resumo}
                </p>
              </CardHeader>
              <CardContent className="flex flex-grow flex-col pt-0">
                <ul className="mb-6 flex-grow space-y-3">
                  {p.itens.map((item) => (
                    <li key={item} className="flex items-start space-x-3">
                      <Check className="mt-0.5 h-5 w-5 flex-shrink-0 text-cyan-500" />
                      <span className="text-sm text-zinc-600 dark:text-zinc-400">
                        {item}
                      </span>
                    </li>
                  ))}
                </ul>
                <div className="mt-auto">
                  <LeadCtaButton
                    origin={`Pacotes:${p.nome ?? "pacote"}`}
                    className={`group/btn inline-flex w-full items-center justify-center rounded-lg px-4 py-2 text-sm font-semibold transition-transform hover:scale-[1.02] ${
                      p.destaque
                        ? "bg-gradient-to-r from-orange-500 to-orange-400 text-white shadow"
                        : "border-2 border-navy-500 text-navy-700 dark:text-navy-300"
                    }`}
                  >
                    Solicitar proposta
                    <ArrowRight className="ml-2 h-4 w-4 transition-transform duration-300 group-hover/btn:translate-x-1" />
                  </LeadCtaButton>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>

        <p className="mt-8 text-center text-sm text-zinc-500 dark:text-zinc-400">
          Também atendemos serviços avulsos: landing pages, sites, setup de Meta
          e Google Ads, Google Meu Negócio, automação de WhatsApp/CRM e
          manutenção de sites.
        </p>
      </Container>
    </Section>
  );
}
