import {
  Megaphone,
  MessageCircle,
  Bot,
  KanbanSquare,
  Users,
  CheckCircle2,
  TrendingUp,
  ArrowRight,
  ArrowDown,
  Radar,
  Gauge,
  PiggyBank,
} from "lucide-react";

const ETAPAS = [
  {
    icon: Megaphone,
    titulo: "Anúncio Meta Ads",
    cor: "from-blue-500 to-cyan-500",
  },
  {
    icon: MessageCircle,
    titulo: "WhatsApp Oficial",
    cor: "from-green-500 to-emerald-500",
  },
  {
    icon: Bot,
    titulo: "IA atende e qualifica",
    cor: "from-orange-500 to-orange-400",
  },
  {
    icon: KanbanSquare,
    titulo: "Lead entra no CRM",
    cor: "from-cyan-500 to-blue-500",
  },
  {
    icon: Users,
    titulo: "Equipe acompanha",
    cor: "from-purple-500 to-fuchsia-500",
  },
  {
    icon: CheckCircle2,
    titulo: "Conversão registrada",
    cor: "from-emerald-500 to-green-500",
  },
  {
    icon: TrendingUp,
    titulo: "Dados otimizam campanhas",
    cor: "from-orange-500 to-red-400",
  },
] as const;

const REFORCOS = [
  {
    icon: Radar,
    texto: "Saiba quais campanhas realmente geram oportunidades.",
  },
  {
    icon: Gauge,
    texto:
      "Transforme conversas do WhatsApp em dados para melhorar suas campanhas.",
  },
  {
    icon: PiggyBank,
    texto: "Mais dados para otimizar. Menos desperdício de verba.",
  },
] as const;

function StepCard({
  icon: Icon,
  titulo,
  cor,
  numero,
}: {
  icon: React.ElementType;
  titulo: string;
  cor: string;
  numero: number;
}) {
  return (
    <div className="flex w-full flex-col items-center gap-2 rounded-2xl border border-white/10 bg-white/5 p-4 text-center lg:w-36">
      <span
        className={`inline-flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br ${cor}`}
      >
        <Icon className="h-6 w-6 text-white" />
      </span>
      <p className="text-xs font-semibold uppercase tracking-wide text-navy-100/40">
        {numero}
      </p>
      <p className="text-sm font-semibold leading-tight text-white">{titulo}</p>
    </div>
  );
}

/**
 * Seção comercial principal: mostra o ciclo completo Meta Ads → WhatsApp →
 * IA → CRM → equipe → conversão → dados que voltam a otimizar campanhas.
 * Fluxo horizontal (com setas) no desktop, empilhado (setas para baixo) no
 * mobile — mesma sequência de dados, só muda a orientação.
 */
export function EcossistemaMetaAds() {
  return (
    <div>
      <div className="mb-12 text-center">
        <span className="mb-4 inline-flex items-center gap-2 rounded-full border border-orange-400/30 bg-orange-400/10 px-4 py-2 text-sm font-semibold text-orange-300">
          <Megaphone className="h-4 w-4" />
          Do anúncio à venda
        </span>
        <h2 className="mb-4 text-3xl font-bold text-white sm:text-4xl">
          Um ecossistema conectado, do clique à conversão
        </h2>
        <p className="mx-auto max-w-2xl text-lg text-navy-100/70">
          A LeadForge conecta a origem de cada lead ao que acontece depois no
          atendimento — para você enxergar o caminho completo, não só o clique
          no anúncio.
        </p>
      </div>

      {/* Fluxo — desktop: linha horizontal com setas */}
      <div className="hidden flex-wrap items-center justify-center gap-3 lg:flex">
        {ETAPAS.map((etapa, i) => (
          <div key={etapa.titulo} className="flex items-center gap-3">
            {i > 0 && (
              <ArrowRight className="h-5 w-5 flex-shrink-0 text-navy-100/25" />
            )}
            <StepCard {...etapa} numero={i + 1} />
          </div>
        ))}
      </div>

      {/* Fluxo — mobile: coluna com setas para baixo */}
      <div className="mx-auto flex max-w-xs flex-col items-center gap-3 lg:hidden">
        {ETAPAS.map((etapa, i) => (
          <div key={etapa.titulo} className="flex flex-col items-center gap-3">
            {i > 0 && (
              <ArrowDown className="h-5 w-5 flex-shrink-0 text-navy-100/25" />
            )}
            <StepCard {...etapa} numero={i + 1} />
          </div>
        ))}
      </div>

      {/* Reforço da mensagem — sem prometer campanha mais barata */}
      <div className="mt-14 grid gap-4 sm:grid-cols-3">
        {REFORCOS.map((r) => {
          const Icon = r.icon;
          return (
            <div
              key={r.texto}
              className="flex items-start gap-3 rounded-xl border border-white/10 bg-white/5 p-5"
            >
              <Icon className="mt-0.5 h-5 w-5 flex-shrink-0 text-orange-300" />
              <p className="text-sm leading-relaxed text-navy-100/80">
                {r.texto}
              </p>
            </div>
          );
        })}
      </div>
      <p className="mx-auto mt-6 max-w-2xl text-center text-xs text-navy-100/40">
        Mais dados de atendimento ajudam a buscar um menor custo por lead e um
        melhor uso do orçamento de mídia — não garantimos redução de custo, cada
        conta e mercado tem um resultado diferente.
      </p>
    </div>
  );
}
