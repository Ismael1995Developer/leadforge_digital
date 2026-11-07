import Link from "next/link";
import {
  AlertTriangle,
  Bot,
  CalendarDays,
  ContactRound,
  FolderKanban,
  KanbanSquare,
  ListChecks,
  MessageSquareText,
  MessagesSquare,
  PieChart,
  Workflow,
} from "lucide-react";
import { Container } from "@website/components/ui/Container";
import { Section } from "@website/components/ui/Section";
import { cn } from "@website/utils/cn";
import {
  FLOW,
  FLOW_CANAIS,
  FLOW_CANAIS_INTRO,
  FLOW_OFERTA_ASSOCIADA,
  FLOW_RECURSOS_INTRO,
  DISPONIBILIDADE,
  type Disponibilidade,
  FLOW_PROBLEMAS,
  FLOW_RECURSOS,
  type Recurso,
} from "@website/content/leadforge-flow";
import { FlowStatusBadge } from "./FlowStatusBadge";

const ICONES: Record<Recurso["icone"], React.ElementType> = {
  funil: KanbanSquare,
  contatos: ContactRound,
  mensagens: MessageSquareText,
  whatsapp: MessagesSquare,
  tarefas: ListChecks,
  projetos: FolderKanban,
  calendario: CalendarDays,
  relatorios: PieChart,
};

/** Problemas que o produto ataca. Cartões lado a lado com numeração discreta. */
export function FlowProblemas() {
  return (
    <Section background="default" id="problemas">
      <Container>
        <div className="max-w-2xl">
          <h2 className="text-3xl font-extrabold tracking-tight text-navy-950 sm:text-4xl">
            Quando a venda depende de lembrar de tudo
          </h2>
          <p className="mt-4 text-lg leading-relaxed text-slate-700">
            Na maioria dos pequenos negócios, o comercial funciona na base do
            esforço. O LeadForge Flow existe para tirar esse peso da memória das
            pessoas.
          </p>
        </div>
        <ul className="mt-10 grid gap-5 sm:grid-cols-2">
          {FLOW_PROBLEMAS.map((problema, i) => (
            <li
              key={problema.titulo}
              className="group relative overflow-hidden rounded-2xl border border-slate-200 bg-slate-50 p-6 transition-colors hover:border-orange-300 motion-reduce:transition-none"
            >
              <span
                aria-hidden="true"
                className="absolute -right-2 -top-4 select-none text-7xl font-black text-slate-200/70"
              >
                {i + 1}
              </span>
              <AlertTriangle
                aria-hidden="true"
                className="relative mb-3 h-6 w-6 text-orange-700"
              />
              <h3 className="relative text-lg font-bold text-navy-950">
                {problema.titulo}
              </h3>
              <p className="relative mt-2 text-sm leading-relaxed text-slate-700">
                {problema.texto}
              </p>
            </li>
          ))}
        </ul>
      </Container>
    </Section>
  );
}

/** Legenda: só os estágios que aparecem na página. */
function FlowLegenda() {
  const usados = new Set<Disponibilidade>(
    [...FLOW_RECURSOS, ...FLOW_CANAIS].map((item) => item.status),
  );
  return (
    <dl className="mt-5 flex flex-wrap gap-x-6 gap-y-3">
      {(Object.keys(DISPONIBILIDADE) as Disponibilidade[])
        .filter((status) => usados.has(status))
        .map((status) => (
          <div key={status} className="flex items-center gap-2">
            <dt>
              <FlowStatusBadge status={status} />
            </dt>
            <dd className="text-xs text-slate-700">
              {DISPONIBILIDADE[status].explicacao}
            </dd>
          </div>
        ))}
    </dl>
  );
}

/** Grade assimétrica de recursos, cada um com o seu status de disponibilidade. */
export function FlowRecursos() {
  return (
    <Section background="muted" id="recursos">
      <Container>
        <div className="max-w-2xl">
          <h2 className="text-3xl font-extrabold tracking-tight text-navy-950 sm:text-4xl">
            CRM, funil e rotina comercial no mesmo ambiente
          </h2>
          <p className="mt-4 text-lg leading-relaxed text-slate-700">
            {FLOW_RECURSOS_INTRO}
          </p>
          <FlowLegenda />
        </div>
        <ul className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {FLOW_RECURSOS.map((recurso) => {
            const Icone = ICONES[recurso.icone];
            return (
              <li
                key={recurso.titulo}
                className={cn(
                  "flex flex-col rounded-2xl border border-slate-200 bg-white p-6 shadow-sm transition-all hover:-translate-y-0.5 hover:border-cyan-400 hover:shadow-md motion-reduce:transition-none motion-reduce:hover:translate-y-0",
                  recurso.destaque && "lg:col-span-2",
                )}
              >
                <div className="mb-4 flex items-start justify-between gap-3">
                  <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-navy-900 text-cyan-300">
                    <Icone aria-hidden="true" className="h-5 w-5" />
                  </span>
                  <FlowStatusBadge status={recurso.status} />
                </div>
                <h3 className="text-lg font-bold text-navy-950">
                  {recurso.titulo}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-700">
                  {recurso.texto}
                </p>
              </li>
            );
          })}
        </ul>
      </Container>
    </Section>
  );
}

const ICONES_CANAL: Record<string, React.ElementType> = {
  WhatsApp: MessagesSquare,
  "Inteligência artificial": Bot,
  Automações: Workflow,
};

/** WhatsApp, IA e automações, só conforme a disponibilidade real. */
export function FlowCanais() {
  return (
    <Section background="navy" id="whatsapp-ia">
      <Container>
        <div className="max-w-2xl">
          <h2 className="text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
            WhatsApp, IA e automações: em que estágio estão
          </h2>
          <p className="mt-4 text-lg leading-relaxed text-navy-100/85">
            {FLOW_CANAIS_INTRO}
          </p>
        </div>
        <ul className="mt-10 grid gap-5 lg:grid-cols-3">
          {FLOW_CANAIS.map((canal) => {
            const Icone = ICONES_CANAL[canal.titulo] ?? Workflow;
            return (
              <li
                key={canal.titulo}
                className="flex flex-col rounded-2xl border border-white/15 bg-white/[0.06] p-6"
              >
                <div className="mb-4 flex items-start justify-between gap-3">
                  <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-white/10 text-cyan-200">
                    <Icone aria-hidden="true" className="h-5 w-5" />
                  </span>
                  <FlowStatusBadge status={canal.status} />
                </div>
                <h3 className="text-lg font-bold text-white">{canal.titulo}</h3>
                <p className="mt-2 text-sm leading-relaxed text-navy-100/85">
                  {canal.texto}
                </p>
                <p className="mt-4 border-t border-white/10 pt-4 text-xs leading-relaxed text-navy-100/70">
                  {canal.nota}
                </p>
              </li>
            );
          })}
        </ul>
        <p className="mt-8 text-sm text-navy-100/80">
          {FLOW_OFERTA_ASSOCIADA.texto}{" "}
          <Link
            href={FLOW.paginaWhatsapp}
            className="font-semibold text-cyan-200 underline underline-offset-4 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            {FLOW_OFERTA_ASSOCIADA.link}
          </Link>
          .
        </p>
      </Container>
    </Section>
  );
}
