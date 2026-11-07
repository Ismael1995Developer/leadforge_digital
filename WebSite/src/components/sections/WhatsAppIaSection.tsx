import Link from "next/link";
import {
  ArrowRight,
  BriefcaseBusiness,
  ContactRound,
  KanbanSquare,
  Gauge,
  MessagesSquare,
} from "lucide-react";
import { Container } from "@website/components/ui/Container";
import { Section } from "@website/components/ui/Section";
import { FLOW } from "@website/content/leadforge-flow";
import { FlowPreview } from "./leadforge-flow/FlowPreview";

const DESTAQUES = [
  {
    icone: ContactRound,
    titulo: "CRM",
    texto: "Contatos e histórico de cada cliente em uma ficha só.",
  },
  {
    icone: BriefcaseBusiness,
    titulo: "Gestão comercial",
    texto: "Rotina de vendas e retornos acompanhada em um só ambiente.",
  },
  {
    icone: KanbanSquare,
    titulo: "Organização",
    texto: "Funil de vendas visual: cada oportunidade na etapa certa.",
  },
  {
    icone: Gauge,
    titulo: "Produtividade",
    texto: "Modelos de mensagem e retornos para a equipe atender mais rápido.",
  },
] as const;

/**
 * Seção da home do LeadForge Flow (CRM e organização comercial). Fica em
 * poucas frases e leva à landing `/leadforge-flow`; o detalhe de WhatsApp e IA
 * mora em `/crm-whatsapp-ia`, para as duas páginas não disputarem a mesma busca.
 */
export function WhatsAppIaSection() {
  return (
    <Section
      background="navy"
      className="relative overflow-hidden"
      id="leadforge-flow"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-32 top-0 h-96 w-96 rounded-full bg-cyan-500/15 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -left-32 bottom-0 h-96 w-96 rounded-full bg-orange-500/10 blur-3xl"
      />
      <Container className="relative z-10">
        <div className="grid items-center gap-12 lg:grid-cols-[1.05fr_1fr] lg:gap-16">
          <div>
            <p className="mb-5 inline-flex items-center gap-2 rounded-full border border-cyan-400/30 bg-cyan-400/10 px-4 py-1.5 text-sm font-semibold text-cyan-200">
              {FLOW.nome} · SaaS de CRM e gestão comercial
            </p>
            <h2 className="text-balance text-3xl font-extrabold leading-tight tracking-tight text-white sm:text-4xl lg:text-5xl">
              O CRM que organiza a{" "}
              <span className="bg-gradient-to-r from-cyan-300 to-orange-300 bg-clip-text text-transparent">
                rotina comercial
              </span>{" "}
              da sua empresa
            </h2>
            <p className="mt-5 max-w-xl text-lg leading-relaxed text-navy-100/85">
              O <strong className="text-white">{FLOW.nome}</strong> reúne
              contatos, funil de vendas e atendimento em um só lugar, para a
              equipe saber o estado de cada oportunidade e o próximo passo. É
              uma plataforma SaaS em preparação comercial: o caminho hoje é a
              demonstração.
            </p>

            <ul className="mt-8 grid gap-4 sm:grid-cols-2">
              {DESTAQUES.map((item) => (
                <li
                  key={item.titulo}
                  className="rounded-2xl border border-white/15 bg-white/[0.06] p-4 transition-colors hover:border-cyan-300/40 motion-reduce:transition-none"
                >
                  <item.icone
                    aria-hidden="true"
                    className="mb-2 h-5 w-5 text-cyan-300"
                  />
                  <h3 className="text-sm font-bold text-white">
                    {item.titulo}
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-navy-100/80">
                    {item.texto}
                  </p>
                </li>
              ))}
            </ul>

            <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
              <Link
                href={FLOW.path}
                className="group inline-flex items-center justify-center gap-2 rounded-lg bg-orange-700 px-6 py-3.5 whitespace-nowrap text-base font-bold text-white shadow-lg shadow-orange-900/30 transition-all hover:-translate-y-0.5 hover:bg-orange-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white motion-reduce:transition-none motion-reduce:hover:translate-y-0"
              >
                Conhecer o {FLOW.nome}
                <ArrowRight
                  aria-hidden="true"
                  className="h-5 w-5 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none"
                />
              </Link>
              <Link
                href={FLOW.paginaWhatsapp}
                className="inline-flex items-center justify-center gap-2 rounded-lg border border-white/30 px-6 py-3.5 whitespace-nowrap text-base font-semibold text-white transition-colors hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white motion-reduce:transition-none"
              >
                <MessagesSquare aria-hidden="true" className="h-5 w-5" />
                Oferta de CRM com WhatsApp e IA
              </Link>
            </div>
          </div>

          <FlowPreview />
        </div>
      </Container>
    </Section>
  );
}
