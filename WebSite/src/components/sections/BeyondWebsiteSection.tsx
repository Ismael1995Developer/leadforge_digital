import { Container } from "@frontend/components/ui/Container";
import { Section } from "@frontend/components/ui/Section";
import {
  BentoCard,
  BentoGrid,
} from "@frontend/components/ui/magicui/BentoGrid";
import { AnimatedGridPattern } from "@frontend/components/ui/magicui/AnimatedGridPattern";
import { LeadCtaButton } from "../shared/LeadCtaButton";
import {
  Target,
  Search,
  Gauge,
  Plug,
  TrendingUp,
  Workflow,
  BarChart3,
  Sparkles,
  MessageCircle,
  Mail,
  CalendarDays,
  Users,
  ArrowUp,
  ArrowRight,
} from "lucide-react";

/* -------------------------------------------------------------------------- */
/*        Ilustrações neon de cada bloco (decorativas, aria-hidden no card)    */
/* -------------------------------------------------------------------------- */

/** Radar holográfico: anéis, varredura girando e pontos detectados. */
function FundoEstrategia() {
  return (
    <div className="absolute inset-0 flex items-start justify-center pt-6 md:pt-10">
      <div className="relative flex h-36 w-36 items-center justify-center md:h-64 md:w-64">
        {[100, 72, 44].map((p) => (
          <span
            key={p}
            style={{ width: `${p}%`, height: `${p}%` }}
            className="absolute rounded-full border border-cyan-300/30 shadow-[0_0_14px_rgba(34,211,238,0.15)]"
          />
        ))}
        <span className="absolute h-px w-full bg-gradient-to-r from-transparent via-cyan-300/30 to-transparent" />
        <span className="absolute h-full w-px bg-gradient-to-b from-transparent via-cyan-300/30 to-transparent" />
        {/* varredura */}
        <span className="absolute inset-0 animate-[spin_7s_linear_infinite] rounded-full bg-[conic-gradient(from_0deg,rgba(34,211,238,0.35),transparent_22%)]" />
        {/* alvos detectados */}
        <span className="absolute left-[24%] top-[30%] h-2 w-2 rounded-full bg-cyan-300 shadow-[0_0_10px_#67e8f9]" />
        <span className="absolute bottom-[26%] right-[22%] h-1.5 w-1.5 rounded-full bg-violet-300 shadow-[0_0_10px_#c4b5fd]" />
        {/* núcleo */}
        <span className="absolute h-[16%] w-[16%] rounded-full bg-gradient-to-br from-orange-400 to-orange-600 shadow-[0_0_30px_rgba(251,146,60,0.8)]" />
      </div>
    </div>
  );
}

function FundoSeo() {
  return (
    <div className="absolute inset-x-6 top-6 space-y-2">
      <div className="flex items-center gap-2 rounded-full border border-cyan-300/25 bg-white/[0.04] px-3 py-2 shadow-[0_0_14px_rgba(34,211,238,0.12)]">
        <Search className="h-3.5 w-3.5 text-cyan-300" />
        <span className="h-2 w-2/3 rounded bg-white/15" />
      </div>
      <div className="flex items-center gap-2 rounded-lg border border-cyan-300/50 bg-cyan-400/10 p-2 shadow-[0_0_20px_rgba(34,211,238,0.3)]">
        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-gradient-to-br from-cyan-400 to-blue-600 shadow-[0_0_10px_rgba(34,211,238,0.6)]">
          <ArrowUp className="h-3 w-3 text-white" />
        </span>
        <span className="flex-1">
          <span className="block h-2 w-3/4 rounded bg-cyan-200/70" />
          <span className="mt-1.5 block h-1.5 w-1/2 rounded bg-white/20" />
        </span>
      </div>
    </div>
  );
}

function FundoPerformance() {
  return (
    <div className="absolute inset-x-0 top-5 flex justify-center">
      <svg viewBox="0 0 120 72" className="h-24 w-40">
        <defs>
          <linearGradient id="bento-gauge" x1="0" x2="1">
            <stop offset="0%" stopColor="#22d3ee" />
            <stop offset="100%" stopColor="#a78bfa" />
          </linearGradient>
        </defs>
        {/* marcações */}
        {Array.from({ length: 11 }).map((_, i) => {
          const a = Math.PI + (i * Math.PI) / 10;
          return (
            <line
              key={i}
              x1={60 + Math.cos(a) * 58}
              y1={64 + Math.sin(a) * 58}
              x2={60 + Math.cos(a) * 53}
              y2={64 + Math.sin(a) * 53}
              stroke="rgba(255,255,255,0.25)"
              strokeWidth="1"
            />
          );
        })}
        <path
          d="M12 64 A48 48 0 0 1 108 64"
          fill="none"
          stroke="rgba(255,255,255,0.1)"
          strokeWidth="7"
          strokeLinecap="round"
        />
        <path
          d="M12 64 A48 48 0 0 1 98 36"
          fill="none"
          stroke="url(#bento-gauge)"
          strokeWidth="7"
          strokeLinecap="round"
          className="drop-shadow-[0_0_6px_rgba(34,211,238,0.9)]"
        />
        <circle cx="60" cy="64" r="4" fill="#fff" />
        <line
          x1="60"
          y1="64"
          x2="90"
          y2="42"
          stroke="#fff"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
      </svg>
    </div>
  );
}

/** Hub central ligado a quatro ferramentas, com luz fluindo nas ligações. */
function FundoIntegracoes() {
  const nos = [
    { Icon: MessageCircle, x: 18, y: 22 },
    { Icon: Mail, x: 82, y: 22 },
    { Icon: CalendarDays, x: 18, y: 78 },
    { Icon: Users, x: 82, y: 78 },
  ];
  return (
    <div className="absolute inset-x-0 top-3 flex justify-center">
      <div className="relative h-28 w-44">
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          className="absolute inset-0 h-full w-full"
        >
          {nos.map(({ x, y }) => (
            <g key={`${x}-${y}`}>
              <line
                x1="50"
                y1="50"
                x2={x}
                y2={y}
                stroke="rgba(103,232,249,0.3)"
                strokeWidth="1"
                vectorEffect="non-scaling-stroke"
              />
              <line
                x1="50"
                y1="50"
                x2={x}
                y2={y}
                stroke="#67e8f9"
                strokeWidth="1.5"
                vectorEffect="non-scaling-stroke"
                className="animate-hero-fluxo"
                style={{ strokeDasharray: "4 8" }}
              />
            </g>
          ))}
        </svg>
        {nos.map(({ Icon, x, y }) => (
          <span
            key={`${x}-${y}`}
            style={{ left: `${x}%`, top: `${y}%` }}
            className="absolute flex h-8 w-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-lg border border-white/15 bg-[#0b1730] shadow-[0_0_12px_rgba(34,211,238,0.25)]"
          >
            <Icon className="h-3.5 w-3.5 text-cyan-300" />
          </span>
        ))}
        <span className="absolute left-1/2 top-1/2 flex h-10 w-10 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-xl bg-gradient-to-br from-orange-400 to-orange-600 shadow-[0_0_24px_rgba(251,146,60,0.7)]">
          <Plug className="h-4 w-4 text-white" />
        </span>
      </div>
    </div>
  );
}

function FundoFunil() {
  return (
    <div className="absolute inset-x-0 top-6 flex flex-col items-center gap-1.5">
      {["w-40", "w-32", "w-24", "w-14"].map((w, i) => (
        <span
          key={w}
          className={`h-3.5 rounded-full ${w} ${
            i === 3
              ? "bg-gradient-to-r from-orange-500 to-orange-400 shadow-[0_0_16px_rgba(251,146,60,0.7)]"
              : "bg-gradient-to-r from-cyan-400/80 via-sky-400/70 to-violet-500/70 shadow-[0_0_12px_rgba(34,211,238,0.4)]"
          }`}
          style={{ opacity: 1 - i * 0.12 }}
        />
      ))}
    </div>
  );
}

function FundoAutomacao() {
  const etapas = ["Novo contato", "Mensagem automática", "Tarefa criada"];
  return (
    // no celular as etapas quebram linha (sem conectores) em vez de cortar
    <div className="absolute inset-x-4 top-6 flex flex-wrap items-center justify-center gap-2 sm:inset-x-6 sm:top-8 sm:gap-0">
      {etapas.map((etapa, i) => (
        <div key={etapa} className="flex items-center">
          <span
            className={`whitespace-nowrap rounded-full border px-3 py-1.5 text-[11px] font-medium backdrop-blur ${
              i === etapas.length - 1
                ? "border-orange-400/50 bg-orange-400/10 text-orange-200 shadow-[0_0_16px_rgba(251,146,60,0.35)]"
                : "border-cyan-300/40 bg-cyan-400/10 text-cyan-100 shadow-[0_0_14px_rgba(34,211,238,0.25)]"
            }`}
          >
            {etapa}
          </span>
          {i < etapas.length - 1 && (
            <svg
              viewBox="0 0 40 6"
              className="hidden h-1.5 w-8 sm:block lg:w-10"
            >
              <line
                x1="0"
                y1="3"
                x2="40"
                y2="3"
                stroke="rgba(103,232,249,0.25)"
                strokeWidth="2"
              />
              <line
                x1="0"
                y1="3"
                x2="40"
                y2="3"
                stroke="#67e8f9"
                strokeWidth="2"
                className="animate-hero-fluxo"
                style={{ strokeDasharray: "5 7" }}
              />
            </svg>
          )}
        </div>
      ))}
    </div>
  );
}

function FundoDados() {
  const barras = [35, 50, 42, 65, 58, 80, 72, 95];
  return (
    <div className="absolute inset-x-8 top-5 h-24">
      <div className="flex h-full items-end gap-2">
        {barras.map((h, i) => (
          <span
            key={i}
            style={{ height: `${h}%` }}
            className={`flex-1 rounded-t-md ${
              i === barras.length - 1
                ? "bg-gradient-to-t from-orange-600 to-orange-300 shadow-[0_0_18px_rgba(251,146,60,0.6)]"
                : "bg-gradient-to-t from-indigo-500/40 to-cyan-300/80 shadow-[0_0_10px_rgba(34,211,238,0.25)]"
            }`}
          />
        ))}
      </div>
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        className="absolute inset-0 h-full w-full"
      >
        <path
          d="M4 72 C 18 60, 26 66, 38 44 S 60 40, 70 24 S 88 14, 96 4"
          fill="none"
          stroke="#e0f2fe"
          strokeWidth="1.6"
          vectorEffect="non-scaling-stroke"
          className="drop-shadow-[0_0_4px_rgba(224,242,254,0.9)]"
        />
      </svg>
    </div>
  );
}

/* -------------------------------------------------------------------------- */

/**
 * Bento: o bloco grande (2×2) abre o mosaico; os largos fecham. Os textos são
 * os mesmos da grade de cartões que havia aqui.
 */
const differentiators = [
  {
    icon: Target,
    title: "Estratégia",
    description:
      "Planejamento focado em resultados e crescimento do seu negócio",
    color: "text-cyan-300",
    fundo: <FundoEstrategia />,
    className: "md:col-span-2 md:row-span-2",
  },
  {
    icon: Search,
    title: "SEO Técnico",
    description: "Otimização avançada para aparecer no topo das buscas",
    color: "text-sky-300",
    fundo: <FundoSeo />,
    className: "",
  },
  {
    icon: Gauge,
    title: "Performance",
    description: "Sites ultrarrápidos que convertem mais e ranqueiam melhor",
    color: "text-cyan-300",
    fundo: <FundoPerformance />,
    className: "",
  },
  {
    icon: Plug,
    title: "Integrações",
    description: "Conecte com todas as ferramentas que seu negócio precisa",
    color: "text-orange-300",
    fundo: <FundoIntegracoes />,
    className: "",
  },
  {
    icon: TrendingUp,
    title: "Funil",
    description: "Estrutura completa de conversão desde o primeiro contato",
    color: "text-violet-300",
    fundo: <FundoFunil />,
    className: "",
  },
  {
    icon: Workflow,
    title: "Automação",
    description:
      "Automatize processos e economize tempo com workflows inteligentes",
    color: "text-orange-300",
    fundo: <FundoAutomacao />,
    className: "md:col-span-2",
  },
  {
    icon: BarChart3,
    title: "Análise de Dados",
    description: "Métricas e insights para tomar decisões baseadas em dados",
    color: "text-cyan-300",
    fundo: <FundoDados />,
    className: "md:col-span-2",
  },
];

export function BeyondWebsiteSection() {
  return (
    <Section
      background="dark"
      className="relative overflow-hidden bg-gradient-to-b from-[#050b1a] via-navy-950 to-[#050b1a] py-20"
    >
      {/* fundo espacial: grade animada, brilhos e horizonte */}
      <AnimatedGridPattern
        numSquares={18}
        maxOpacity={0.2}
        duration={5}
        className="stroke-white/[0.05] text-cyan-400 [-webkit-mask-image:radial-gradient(ellipse_at_50%_40%,black_30%,transparent_80%)] [mask-image:radial-gradient(ellipse_at_50%_40%,black_30%,transparent_80%)]"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute -left-40 top-1/4 h-[30rem] w-[30rem] rounded-full bg-cyan-500/10 blur-3xl"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute -right-40 bottom-1/4 h-[30rem] w-[30rem] rounded-full bg-violet-600/15 blur-3xl"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-cyan-300/40 to-transparent"
      />

      <Container className="relative z-10">
        <div className="mx-auto max-w-7xl">
          <div className="mb-16 text-center">
            <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-orange-400/30 bg-orange-400/10 px-4 py-2 shadow-[0_0_24px_-6px_rgba(251,146,60,0.6)] backdrop-blur-sm">
              <Sparkles className="h-4 w-4 text-orange-400" />
              <span className="text-sm font-semibold text-orange-300">
                Muito além de um site
              </span>
            </div>
            <h2 className="mb-6 bg-gradient-to-r from-white via-orange-100 to-cyan-100 bg-clip-text text-4xl font-bold text-transparent sm:text-5xl lg:text-6xl">
              Agência com visão de <br />
              <span className="bg-gradient-to-r from-orange-300 via-cyan-300 to-violet-300 bg-clip-text text-transparent">
                crescimento digital
              </span>
            </h2>
            <p className="mx-auto max-w-3xl text-xl leading-relaxed text-zinc-300">
              Não entregamos apenas um site. Criamos presença digital completa
              que gera leads, organiza atendimento e faz seu negócio crescer.
            </p>
          </div>

          <BentoGrid>
            {differentiators.map((item) => (
              <BentoCard
                key={item.title}
                titulo={item.title}
                descricao={item.description}
                Icon={item.icon}
                corIcone={item.color}
                fundo={item.fundo}
                className={item.className}
              />
            ))}
          </BentoGrid>

          <div className="mt-16 text-center">
            <p className="mb-6 text-lg text-zinc-300">
              Pronto para transformar sua presença digital?
            </p>
            {/* era um selo com cara de botão que não fazia nada: agora abre
                o formulário de contato */}
            <LeadCtaButton
              origin="AlemDoSite"
              className="group inline-flex items-center gap-2 rounded-full border border-cyan-300/40 bg-gradient-to-r from-orange-500/20 to-cyan-500/20 px-6 py-3 text-sm font-semibold text-white shadow-[0_0_30px_-8px_rgba(34,211,238,0.6)] backdrop-blur-sm transition-all hover:border-cyan-300/70 hover:shadow-[0_0_36px_-6px_rgba(34,211,238,0.8)]"
            >
              <Target className="h-5 w-5 text-orange-400" />
              Vamos conversar sobre seu projeto
              <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
            </LeadCtaButton>
          </div>
        </div>
      </Container>
    </Section>
  );
}
