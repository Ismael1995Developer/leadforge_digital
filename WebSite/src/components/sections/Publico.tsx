import { Container } from "@frontend/components/ui/Container";
import { Section } from "@frontend/components/ui/Section";
import { Card, CardContent } from "@frontend/components/ui/Card";
import { Scissors, Stethoscope, Scale, Store, Target } from "lucide-react";

const publicos = [
  {
    icon: Scissors,
    title: "Salões, barbearias e estética",
    description: "Agenda cheia e clientes recorrentes com presença e captação.",
  },
  {
    icon: Stethoscope,
    title: "Clínicas e profissionais da saúde",
    description: "Autoridade, agendamentos e atendimento organizado.",
  },
  {
    icon: Scale,
    title: "Advocacia e serviços especializados",
    description: "Presença profissional e captação de contatos qualificados.",
  },
  {
    icon: Store,
    title: "Pet shops e comércio local",
    description: "Mais movimento na loja e nas vendas pela internet.",
  },
  {
    icon: Target,
    title: "Negócios que precisam de leads",
    description:
      "Quem quer gerar contatos e organizar o atendimento comercial.",
  },
];

export function Publico() {
  return (
    <Section background="muted">
      <Container>
        <div className="mb-12 text-center">
          <h2 className="mb-4 text-3xl font-bold text-zinc-900 dark:text-white sm:text-4xl">
            Para quem é a LeadForge Digital?
          </h2>
          <p className="mx-auto max-w-3xl text-xl text-zinc-600 dark:text-zinc-400">
            Trabalhamos com pequenos negócios locais e prestadores de serviço
            que querem crescer com mais organização.
          </p>
        </div>

        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-5">
          {publicos.map((p) => {
            const Icon = p.icon;
            return (
              <Card
                key={p.title}
                className="border-zinc-200 transition-all duration-300 hover:scale-[1.03] hover:border-cyan-400 dark:border-zinc-800"
              >
                <CardContent className="p-6 text-center">
                  <div className="mb-4 inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-navy-600 to-cyan-500">
                    <Icon className="h-7 w-7 text-white" />
                  </div>
                  <h3 className="mb-2 text-base font-bold text-zinc-900 dark:text-white">
                    {p.title}
                  </h3>
                  <p className="text-sm text-zinc-600 dark:text-zinc-400">
                    {p.description}
                  </p>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </Container>
    </Section>
  );
}
