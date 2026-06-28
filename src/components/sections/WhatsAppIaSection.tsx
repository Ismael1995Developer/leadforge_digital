import Link from "next/link";
import { Container } from "../../components/ui/Container";
import { Section } from "../../components/ui/Section";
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
  MessageCircle,
} from "lucide-react";
import { PLATAFORMA, RECURSOS, type Recurso } from "../../content/plataforma";

const ICONS: Record<Recurso["icon"], React.ElementType> = {
  radar: Radar,
  workflow: Workflow,
  bot: Bot,
  filetext: FileText,
  barchart: BarChart3,
  messages: MessagesSquare,
  users: MessagesSquare,
  zap: Sparkles,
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
              Plataforma LeadForge · WhatsApp + IA + CRM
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
                Conhecer a plataforma
                <ArrowRight className="h-5 w-5" />
              </Link>
              <Link
                href="/crm-whatsapp-ia#planos"
                className="inline-flex items-center justify-center gap-2 rounded-lg border border-white/25 px-7 py-3 text-base font-semibold text-white transition-colors hover:bg-white/10"
              >
                Ver planos e testar grátis
              </Link>
            </div>
          </div>

          {/* Coluna visual: mock de conversa + IA */}
          <div className="relative mx-auto w-full max-w-md">
            <div className="rounded-3xl border border-white/10 bg-navy-950/60 p-5 shadow-2xl backdrop-blur">
              <div className="mb-4 flex items-center gap-3 border-b border-white/10 pb-3">
                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-green-500">
                  <MessageCircle className="h-5 w-5 text-white" />
                </span>
                <div>
                  <p className="text-sm font-semibold text-white">
                    {PLATAFORMA.nome}
                  </p>
                  <p className="text-xs text-green-400">online · IA ativa</p>
                </div>
              </div>

              <div className="space-y-3 text-sm">
                <div className="max-w-[80%] rounded-2xl rounded-tl-sm bg-white/10 px-3 py-2 text-navy-100/90">
                  Olá! Tenho interesse no serviço de vocês.
                </div>
                <div className="ml-auto max-w-[85%] rounded-2xl rounded-tr-sm bg-green-500/90 px-3 py-2 text-white">
                  Olá! 👋 Tudo bem? Posso te ajudar agora mesmo. Você procura
                  para empresa (CNPJ) ou pessoa física?
                </div>
                <div className="max-w-[80%] rounded-2xl rounded-tl-sm bg-white/10 px-3 py-2 text-navy-100/90">
                  Empresa. Quero mais informações sobre os planos.
                </div>
                <div className="ml-auto max-w-[85%] rounded-2xl rounded-tr-sm bg-green-500/90 px-3 py-2 text-white">
                  Perfeito! Já registrei seu contato no CRM e vou te enviar as
                  opções. ✅
                </div>
              </div>

              <div className="mt-4 flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-2">
                <Bot className="h-4 w-4 text-cyan-400" />
                <span className="text-xs text-navy-100/60">
                  IA respondendo e preenchendo o CRM…
                </span>
              </div>
            </div>
          </div>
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
