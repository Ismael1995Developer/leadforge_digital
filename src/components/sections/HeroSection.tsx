import { Container } from "../../components/ui/Container";
import { Section } from "../../components/ui/Section";
import { Button } from "../../components/ui/Button";
import { Card, CardContent } from "../../components/ui/Card";
import { Target, Globe, Workflow, Search, ArrowRight } from "lucide-react";
import Link from "next/link";
import { LeadCtaButton } from "../shared/LeadCtaButton";
import { EMPRESA } from "@/lib/site";

const pillars = [
  {
    icon: Target,
    title: "Tráfego que gera leads",
    description:
      "Google Ads e Meta Ads focados em contatos qualificados, não em curtidas.",
  },
  {
    icon: Globe,
    title: "Sites e landing pages",
    description:
      "Páginas rápidas e otimizadas para o cliente encontrar, chamar e comprar.",
  },
  {
    icon: Workflow,
    title: "Automação e CRM",
    description:
      "Atendimento organizado, follow-up automático e menos retrabalho no dia a dia.",
  },
  {
    icon: Search,
    title: "Presença local e SEO",
    description:
      "Google Meu Negócio e SEO local para o seu negócio aparecer na sua região.",
  },
];

export function HeroSection() {
  return (
    <Section className="relative overflow-hidden bg-gradient-to-br from-navy-950 via-navy-900 to-navy-800 pt-28">
      {/* malha sutil de fundo */}
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.06]"
        style={{
          backgroundImage:
            "linear-gradient(to right, #fff 1px, transparent 1px), linear-gradient(to bottom, #fff 1px, transparent 1px)",
          backgroundSize: "48px 48px",
        }}
      />
      <Container className="relative z-10">
        <div className="mx-auto max-w-3xl text-center">
          <span className="mb-6 inline-flex items-center gap-2 rounded-full border border-cyan-400/30 bg-cyan-400/10 px-4 py-2 text-sm font-semibold text-cyan-300">
            Marketing • Automação • Tecnologia para pequenos negócios
          </span>

          <h1 className="mb-6 text-4xl font-extrabold leading-tight text-white sm:text-5xl lg:text-6xl">
            Mais contatos e atendimento organizado para{" "}
            <span className="bg-gradient-to-r from-orange-400 to-orange-500 bg-clip-text text-transparent">
              pequenos negócios de {EMPRESA.endereco.cidade} e região
            </span>
          </h1>

          <p className="mx-auto mb-8 max-w-2xl text-lg text-navy-100/80 sm:text-xl">
            A LeadForge Digital ajuda salões, clínicas, escritórios de
            advocacia, pet shops e comércio local a serem encontrados na
            internet, receberem mais pedidos de orçamento e responderem cada
            cliente sem perder conversas. Atendimento presencial e remoto.
          </p>

          <div className="flex flex-col items-center justify-center gap-4 sm:flex-row">
            <LeadCtaButton
              origin="HeroSection"
              className="inline-flex w-full items-center justify-center rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-8 py-3 text-lg font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] sm:w-auto"
            >
              Conversar com a equipe
              <ArrowRight className="ml-2 h-5 w-5" />
            </LeadCtaButton>
            <Button
              variant="outline"
              size="lg"
              className="w-full border-white/30 px-8 text-lg text-white hover:bg-white/10 sm:w-auto"
              asChild
            >
              <Link href="/diagnostico">Diagnóstico automático do site</Link>
            </Button>
          </div>
          <p className="mx-auto mt-4 max-w-xl text-sm text-navy-100/70">
            A conversa abre um formulário curto e a equipe responde. O
            diagnóstico analisa o endereço do seu site e mostra o resultado na
            hora.
          </p>
        </div>

        <div className="mx-auto mt-16 grid max-w-6xl gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {pillars.map((p) => {
            const Icon = p.icon;
            return (
              <Card
                key={p.title}
                className="border-white/10 bg-white/5 backdrop-blur-xl transition-all duration-300 hover:scale-[1.03] hover:border-cyan-400/40"
              >
                <CardContent className="p-6 text-center">
                  <div className="mb-4 inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-cyan-500/20 to-orange-500/20">
                    <Icon className="h-7 w-7 text-cyan-300" />
                  </div>
                  {/* h2, não h3: os pilares vêm logo abaixo do h1 da página e
                      não há h2 entre eles — pular nível quebra a navegação por
                      cabeçalhos do leitor de tela. O tamanho vem das classes,
                      então nada muda visualmente. */}
                  <h2 className="mb-2 text-lg font-bold text-white">
                    {p.title}
                  </h2>
                  <p className="text-sm leading-relaxed text-navy-100/70">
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
