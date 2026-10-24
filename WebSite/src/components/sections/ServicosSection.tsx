import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import {
  ArrowRight,
  BarChart3,
  CircleCheck,
  LayoutDashboard,
  MapPin,
  Megaphone,
  MessageCircle,
  MessagesSquare,
  MonitorSmartphone,
  MousePointerClick,
  PenTool,
  Rocket,
  Search,
  Settings,
  Smartphone,
  Sparkles,
  Store,
  Target,
  TrendingUp,
  UserRound,
  Users,
  Wrench,
} from "lucide-react";
import { Container } from "@frontend/components/ui/Container";
import { Section } from "@frontend/components/ui/Section";
import { ScrollReveal } from "@frontend/components/ui/ScrollReveal";
import { AnimatedGridPattern } from "@frontend/components/ui/magicui/AnimatedGridPattern";

/**
 * Segunda seção da home: o ecossistema de serviços em 6 cartões, logo abaixo
 * da hero (substitui os 4 pilares que ficavam no fim dela). "Saiba mais" leva
 * à página do serviço quando ela existe; senão, à página de serviços.
 *
 * As ilustrações são ícones em composição (sem logos de terceiros — Meta,
 * Google e WhatsApp têm regras próprias de uso de marca).
 */
type Acento = "cyan" | "orange";

const SERVICOS: {
  icon: LucideIcon;
  apoio: [LucideIcon, LucideIcon];
  titulo: string;
  descricao: string;
  itens: string[];
  href: string;
  acento: Acento;
  fundo: string;
}[] = [
  {
    icon: Megaphone,
    apoio: [Target, MousePointerClick],
    titulo: "Tráfego Pago",
    descricao: "Mais pessoas certas conhecendo o seu negócio.",
    itens: [
      "Meta Ads e Google Ads",
      "Campanhas estratégicas",
      "Otimização contínua",
    ],
    href: "/servicos/gestor-trafego",
    acento: "cyan",
    fundo: "from-orange-500 to-amber-400",
  },
  {
    icon: MonitorSmartphone,
    apoio: [Smartphone, Sparkles],
    titulo: "Sites e Landing Pages",
    descricao: "Sites modernos que convertem visitantes em oportunidades.",
    itens: [
      "Site institucional",
      "Landing pages de campanha",
      "Design moderno e responsivo",
    ],
    href: "/servicos/desenvolvimento-moderno",
    acento: "cyan",
    fundo: "from-sky-500 to-indigo-500",
  },
  {
    icon: MessageCircle,
    apoio: [MessagesSquare, Sparkles],
    titulo: "WhatsApp com IA",
    descricao: "Atendimento automático, rápido e inteligente.",
    itens: ["Respostas com IA", "Qualificação de leads", "Integração com CRM"],
    href: "/crm-whatsapp-ia",
    acento: "cyan",
    fundo: "from-emerald-500 to-green-400",
  },
  {
    icon: LayoutDashboard,
    apoio: [UserRound, BarChart3],
    titulo: "CRM e Automação",
    descricao: "Organize seus contatos e oportunidades em um só lugar.",
    itens: [
      "Funil de vendas",
      "Automações inteligentes",
      "Mais organização e controle",
    ],
    href: "/crm-whatsapp-ia",
    acento: "orange",
    fundo: "from-blue-600 to-cyan-500",
  },
  {
    icon: Store,
    apoio: [MapPin, Search],
    titulo: "Google Meu Negócio e SEO Local",
    descricao: "Mais visibilidade na sua região e mais clientes da sua cidade.",
    itens: ["Perfil otimizado", "SEO local", "Mais ligações e visitas"],
    href: "/servicos",
    acento: "cyan",
    fundo: "from-violet-500 to-fuchsia-500",
  },
  {
    icon: Settings,
    apoio: [Wrench, PenTool],
    titulo: "Presença Digital e Manutenção",
    descricao: "Conteúdo, redes sociais e suporte contínuo.",
    itens: [
      "Gestão de redes sociais",
      "Criação de conteúdo",
      "Suporte e manutenção",
    ],
    href: "/servicos",
    acento: "orange",
    fundo: "from-blue-600 to-indigo-500",
  },
];

const ACENTO: Record<
  Acento,
  { numero: string; borda: string; brilho: string }
> = {
  cyan: {
    numero: "border-cyan-400/40 bg-cyan-400/15 text-cyan-300",
    borda: "hover:border-cyan-400/50",
    brilho: "group-hover:bg-cyan-400/20",
  },
  orange: {
    numero: "border-orange-400/40 bg-orange-400/15 text-orange-300",
    borda: "hover:border-orange-400/50",
    brilho: "group-hover:bg-orange-400/20",
  },
};

/** Destaques nos cantos (só desktop) — benefícios, sem número inventado. */
const DESTAQUES: {
  icon: LucideIcon;
  titulo: string;
  texto: string;
  posicao: string;
  inclinacao: string;
  cor: string;
}[] = [
  {
    icon: BarChart3,
    titulo: "Mais visibilidade",
    texto: "para sua marca",
    posicao: "left-0 top-0",
    inclinacao: "[transform:perspective(900px)_rotateY(16deg)_rotate(-5deg)]",
    cor: "text-cyan-300",
  },
  {
    icon: Users,
    titulo: "Mais clientes",
    texto: "para o seu negócio",
    posicao: "left-3 top-36",
    inclinacao: "[transform:perspective(900px)_rotateY(16deg)_rotate(4deg)]",
    cor: "text-sky-300",
  },
  {
    icon: Settings,
    titulo: "Atendimento",
    texto: "mais organizado",
    posicao: "right-0 top-0",
    inclinacao: "[transform:perspective(900px)_rotateY(-16deg)_rotate(-5deg)]",
    cor: "text-cyan-300",
  },
  {
    icon: TrendingUp,
    titulo: "Mais vendas",
    texto: "e crescimento",
    posicao: "right-2 top-44",
    inclinacao: "[transform:perspective(900px)_rotateY(-16deg)_rotate(-4deg)]",
    cor: "text-sky-300",
  },
];

export function ServicosSection() {
  return (
    <Section className="relative overflow-hidden bg-gradient-to-b from-navy-900 via-navy-950 to-[#050b1a]">
      {/* grade animada (quadrados acendendo) e brilhos discretos */}
      <AnimatedGridPattern
        numSquares={24}
        maxOpacity={0.28}
        duration={4}
        className="stroke-white/[0.07] text-cyan-400 [-webkit-mask-image:radial-gradient(ellipse_at_50%_35%,black_40%,transparent_85%)] [mask-image:radial-gradient(ellipse_at_50%_35%,black_40%,transparent_85%)]"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute -left-32 top-1/4 h-96 w-96 rounded-full bg-cyan-500/10 blur-3xl"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute -right-24 top-10 h-80 w-80 rounded-full bg-blue-500/10 blur-3xl"
      />

      <Container className="relative z-10">
        {/* Cabeçalho, com os destaques flutuando nos cantos (xl+) */}
        <div className="relative mb-14">
          <div aria-hidden className="pointer-events-none hidden xl:block">
            {DESTAQUES.map(
              ({ icon: Icon, titulo, texto, posicao, inclinacao, cor }) => (
                // flutuação no de fora, inclinação no de dentro: as duas usam
                // `transform` e, no mesmo elemento, uma anularia a outra.
                <div
                  key={titulo}
                  className={`animate-hero-float absolute z-10 ${posicao}`}
                >
                  <div
                    className={`flex w-52 items-center gap-3 rounded-2xl border border-white/10 bg-gradient-to-br from-navy-800/80 to-navy-950/90 px-4 py-3 shadow-2xl shadow-black/50 backdrop-blur-xl ${inclinacao}`}
                  >
                    <Icon className={`h-8 w-8 shrink-0 ${cor}`} />
                    <div>
                      <p className="text-sm font-bold text-white">{titulo}</p>
                      <p className="text-xs text-navy-100/70">{texto}</p>
                    </div>
                  </div>
                </div>
              ),
            )}
            {/* arco entre os destaques da esquerda */}
            <svg
              viewBox="0 0 120 140"
              className="absolute left-32 top-16 h-36 w-24"
            >
              <defs>
                <linearGradient id="srv-arco" x1="0" x2="1" y1="0" y2="1">
                  <stop offset="0%" stopColor="#22d3ee" />
                  <stop offset="100%" stopColor="#fb923c" />
                </linearGradient>
              </defs>
              <path
                d="M10 10 C 90 10, 110 70, 60 130"
                fill="none"
                stroke="url(#srv-arco)"
                strokeOpacity="0.6"
                strokeWidth="2"
              />
            </svg>
            {/* seta de crescimento à direita */}
            <svg
              viewBox="0 0 260 200"
              className="absolute -right-4 top-6 h-56 w-72"
            >
              <defs>
                <linearGradient id="srv-seta" x1="0" x2="1" y1="1" y2="0">
                  <stop offset="0%" stopColor="#fb923c" />
                  <stop offset="60%" stopColor="#38bdf8" />
                  <stop offset="100%" stopColor="#22d3ee" />
                </linearGradient>
              </defs>
              <path
                d="M10 190 L 70 150 L 105 165 L 160 110 L 190 120 L 240 40"
                fill="none"
                stroke="url(#srv-seta)"
                strokeWidth="5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="M214 40 L 244 32 L 246 64"
                fill="none"
                stroke="#22d3ee"
                strokeWidth="5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>

          <ScrollReveal className="relative mx-auto max-w-3xl text-center">
            <div className="mb-6 flex items-center justify-center gap-4">
              <span className="h-px w-12 bg-gradient-to-r from-transparent to-cyan-400/60" />
              <span className="rounded-full border border-cyan-400/40 bg-cyan-400/10 px-5 py-1.5 text-sm font-semibold text-cyan-300 shadow-[0_0_24px_-6px_rgba(34,211,238,0.6)]">
                Nossos serviços
              </span>
              <span className="h-px w-12 bg-gradient-to-l from-transparent to-cyan-400/60" />
            </div>
            <h2 className="mb-5 text-3xl font-extrabold leading-tight tracking-tight text-white sm:text-4xl lg:text-5xl">
              Soluções completas para o{" "}
              {/* duas linhas no desktop, como no layout aprovado */}
              <br className="hidden lg:block" />
              <span className="text-cyan-400">crescimento</span> do seu{" "}
              <span className="text-orange-400">negócio</span>
            </h2>
            <p className="text-lg leading-relaxed text-navy-100/80">
              Mais do que posts e anúncios. A LeadForge Digital oferece um
              ecossistema de soluções de marketing, tecnologia e automação para
              atrair, organizar e transformar contatos em oportunidades reais de
              crescimento.
            </p>
          </ScrollReveal>
        </div>

        {/* 6 cartões: uma linha no desktop largo */}
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 xl:gap-4">
          {SERVICOS.map(
            (
              {
                icon: Icon,
                apoio,
                titulo,
                descricao,
                itens,
                href,
                acento,
                fundo,
              },
              i,
            ) => {
              const [Apoio1, Apoio2] = apoio;
              const estilo = ACENTO[acento];
              return (
                <article
                  key={titulo}
                  className={`group relative flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-gradient-to-b from-navy-800/60 to-navy-950/80 p-5 shadow-xl shadow-black/30 backdrop-blur-xl transition-all duration-300 hover:-translate-y-1 hover:shadow-[0_24px_50px_-20px_rgba(34,211,238,0.35)] ${estilo.borda}`}
                >
                  <div
                    aria-hidden
                    className={`pointer-events-none absolute -right-12 -top-12 h-36 w-36 rounded-full bg-transparent blur-2xl transition-colors duration-500 ${estilo.brilho}`}
                  />

                  <span
                    className={`mb-3 w-fit rounded-md border px-2 py-0.5 text-xs font-bold ${estilo.numero}`}
                  >
                    {String(i + 1).padStart(2, "0")}
                  </span>

                  {/* ilustração: ícone em destaque com dois apoios */}
                  <div
                    aria-hidden
                    className="relative mx-auto mb-5 flex h-28 w-full items-center justify-center"
                  >
                    <div className="absolute h-24 w-24 rounded-full bg-cyan-400/10 blur-xl" />
                    <div
                      className={`relative flex h-20 w-20 items-center justify-center rounded-2xl bg-gradient-to-br ${fundo} shadow-lg shadow-black/40 transition-transform duration-300 group-hover:scale-105`}
                    >
                      <Icon className="h-10 w-10 text-white" />
                    </div>
                    <span className="absolute right-[18%] top-1 flex h-9 w-9 items-center justify-center rounded-xl border border-white/15 bg-navy-900/90 shadow-lg">
                      <Apoio1 className="h-4 w-4 text-cyan-300" />
                    </span>
                    <span className="absolute bottom-1 right-[12%] flex h-8 w-8 items-center justify-center rounded-xl border border-white/15 bg-navy-900/90 shadow-lg">
                      <Apoio2 className="h-4 w-4 text-orange-300" />
                    </span>
                  </div>

                  <h3 className="mb-2 text-lg font-bold leading-snug text-white">
                    {titulo}
                  </h3>
                  <p className="mb-4 text-sm leading-relaxed text-navy-100/75">
                    {descricao}
                  </p>

                  <ul className="mb-5 space-y-2">
                    {itens.map((item) => (
                      <li
                        key={item}
                        className="flex items-start gap-2 text-[13px] leading-snug text-navy-100/85"
                      >
                        <CircleCheck className="mt-px h-4 w-4 shrink-0 text-cyan-400" />
                        {item}
                      </li>
                    ))}
                  </ul>

                  <Link
                    href={href}
                    className="mt-auto flex items-center justify-between text-sm font-semibold text-cyan-300 transition-colors hover:text-cyan-200"
                  >
                    <span>
                      Saiba mais
                      <span className="sr-only"> sobre {titulo}</span>
                    </span>
                    <span className="flex h-9 w-9 items-center justify-center rounded-full border border-cyan-400/50 transition-colors group-hover:bg-cyan-400/15">
                      <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                    </span>
                  </Link>
                </article>
              );
            },
          )}
        </div>

        {/* CTA da seção: faixa horizontal com borda em degradê */}
        <ScrollReveal className="mt-14 rounded-3xl bg-gradient-to-r from-cyan-500/60 via-white/10 to-orange-500/70 p-px shadow-[0_0_40px_-12px_rgba(251,146,60,0.45)]">
          <div className="flex flex-col items-center gap-6 rounded-3xl bg-navy-950/95 px-6 py-8 text-center lg:flex-row lg:gap-8 lg:px-10 lg:text-left">
            <span
              aria-hidden
              className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-blue-600 to-cyan-500 shadow-lg shadow-cyan-500/30"
            >
              <Rocket className="h-8 w-8 text-white" />
            </span>
            <h3 className="text-2xl font-bold leading-snug text-white lg:max-w-xs">
              Pronto para levar seu negócio ao{" "}
              <span className="text-cyan-400">próximo nível?</span>
            </h3>
            <span
              aria-hidden
              className="hidden h-14 w-px shrink-0 bg-white/15 lg:block"
            />
            <p className="text-base leading-relaxed text-navy-100/80 lg:max-w-md">
              Converse com a nossa equipe e descubra qual solução faz mais
              sentido para a sua realidade.
            </p>
            <Link
              href="/servicos"
              className="group inline-flex w-full shrink-0 items-center justify-center rounded-xl bg-gradient-to-r from-orange-500 to-orange-400 px-7 py-4 text-base font-semibold text-white shadow-lg shadow-orange-500/30 transition-all hover:scale-[1.03] hover:shadow-orange-500/50 sm:w-auto lg:ml-auto"
            >
              Conhecer todas as soluções
              <ArrowRight className="ml-2 h-5 w-5 transition-transform group-hover:translate-x-1" />
            </Link>
          </div>
        </ScrollReveal>
      </Container>
    </Section>
  );
}
