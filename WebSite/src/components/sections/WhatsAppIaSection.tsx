import Link from "next/link";
import { SectionLink } from "../shared/SectionLink";
import { Container } from "@frontend/components/ui/Container";
import { Section } from "@frontend/components/ui/Section";
import {
  Sparkles,
  Bot,
  FileText,
  Radar,
  Workflow,
  BarChart3,
  MessagesSquare,
  ArrowRight,
  Check,
  ShieldCheck,
  Megaphone,
} from "lucide-react";
import { PLATAFORMA, RECURSOS, type Recurso } from "../../content/plataforma";
import { ArteWhatsApp } from "../plataforma/ArteWhatsApp";

const ICONS: Record<Recurso["icon"], React.ElementType> = {
  radar: Radar,
  workflow: Workflow,
  bot: Bot,
  filetext: FileText,
  barchart: BarChart3,
  messages: MessagesSquare,
  users: MessagesSquare,
  zap: Sparkles,
  shield: ShieldCheck,
  megaphone: Megaphone,
};

/**
 * Section da home focada na ferramenta de IA para WhatsApp (LeadForge Flow).
 * Apresenta o agente de IA + CRM e leva para a página de captura.
 */
export function WhatsAppIaSection() {
  return (
    <Section background="navy" className="relative overflow-hidden">
      {/* brilho de fundo */}
      <div className="pointer-events-none absolute -right-32 top-0 h-96 w-96 rounded-full bg-green-500/10 blur-3xl" />
      <div className="pointer-events-none absolute -left-32 bottom-0 h-96 w-96 rounded-full bg-cyan-500/10 blur-3xl" />

      <Container className="relative z-10">
        <div className="grid items-center gap-12 lg:grid-cols-2">
          {/* Coluna texto */}
          <div>
            <span className="mb-5 inline-flex items-center gap-2 rounded-full border border-green-400/30 bg-green-400/10 px-4 py-2 text-sm font-semibold text-green-300">
              <Sparkles className="h-4 w-4" />
              {PLATAFORMA.nome} · produto da LeadForge Digital
            </span>

            <h2 className="mb-5 text-3xl font-extrabold leading-tight text-white sm:text-4xl lg:text-5xl">
              Cansado de perder vendas no{" "}
              <span className="text-green-400">WhatsApp</span>?
            </h2>

            {/* Definição direta (GEO/IAO: responde a intenção no 1º parágrafo) */}
            <p className="mb-6 text-lg leading-relaxed text-navy-100/80">
              O <strong className="text-white">{PLATAFORMA.nome}</strong> é a
              plataforma da LeadForge Digital que une{" "}
              <strong className="text-white">
                WhatsApp, inteligência artificial e CRM
              </strong>{" "}
              em um só lugar. Um agente de IA atende, responde e qualifica seus
              leads 24h por dia — e ainda preenche o CRM sozinho.
            </p>

            <ul className="mb-8 space-y-2.5">
              {[
                "IA respondendo no WhatsApp 24h por dia",
                "Leads organizados em um funil de vendas",
                "Menos trabalho manual, mais conversões",
              ].map((item) => (
                <li key={item} className="flex items-center gap-3">
                  <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-green-500/20">
                    <Check className="h-3.5 w-3.5 text-green-400" />
                  </span>
                  <span className="text-navy-100/90">{item}</span>
                </li>
              ))}
            </ul>

            <div className="flex flex-col gap-3 sm:flex-row">
              <Link
                href="/crm-whatsapp-ia"
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-7 py-3 text-base font-semibold text-white shadow-lg transition-transform hover:scale-[1.03]"
              >
                Conhecer o {PLATAFORMA.nome}
                <ArrowRight className="h-5 w-5" />
              </Link>
              <SectionLink
                href="/crm-whatsapp-ia"
                section="planos"
                className="inline-flex items-center justify-center gap-2 rounded-lg border border-white/25 px-7 py-3 text-base font-semibold text-white transition-colors hover:bg-white/10"
              >
                Ver planos e testar grátis
              </SectionLink>
            </div>
          </div>

          {/* Coluna visual: arte da plataforma (placeholder até a arte ser definida) */}
          <ArteWhatsApp />
        </div>

        {/* Recursos */}
        <div className="mt-16 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {RECURSOS.map((r) => {
            const Icon = ICONS[r.icon];
            return (
              <div
                key={r.titulo}
                className="rounded-2xl border border-white/10 bg-white/5 p-6 transition-all duration-300 hover:border-green-400/30 hover:bg-white/10"
              >
                <div className="mb-4 inline-flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br from-green-500/20 to-cyan-500/20">
                  <Icon className="h-6 w-6 text-green-300" />
                </div>
                <h3 className="mb-2 text-lg font-bold text-white">
                  {r.titulo}
                </h3>
                <p className="text-sm leading-relaxed text-navy-100/70">
                  {r.descricao}
                </p>
              </div>
            );
          })}
        </div>
      </Container>
    </Section>
  );
}
