import Image from "next/image";
import type { LucideIcon } from "lucide-react";
import {
  BatteryFull,
  Bell,
  CheckCircle2,
  Filter,
  Globe,
  LayoutDashboard,
  Lock,
  Megaphone,
  Menu,
  MessageCircle,
  Settings,
  Signal,
  Star,
  Users,
  Wifi,
  Workflow,
} from "lucide-react";

/**
 * Visual da primeira dobra da home: um painel holográfico de vidro, com brilho
 * neon, sobre uma plataforma luminosa — o ecossistema da LeadForge (WhatsApp
 * IA, tráfego pago, CRM e automação) em camadas translúcidas, com anel
 * orbital e estrelas ao fundo.
 *
 * Ilustrativo de propósito: nenhum número, porcentagem ou resultado — o site
 * não publica métrica sem fonte, período e autorização (ver `Projects.tsx`).
 *
 * Para trocar por uma ilustração 3D pronta (render), passe `imagem` (ex.:
 * `/imgs/hero/leadforge-3d.webp`, proporção ~6:5): ela ocupa o mesmo quadro,
 * com os mesmos brilhos de fundo.
 */
export function HeroVisual({
  imagem,
}: {
  imagem?: { src: string; alt: string } | null;
}) {
  return (
    <div className="relative mx-auto w-full max-w-[620px]">
      {/* Brilhos de fundo, respirando devagar */}
      <div
        aria-hidden
        className="animate-hero-brilho pointer-events-none absolute -right-16 -top-16 h-80 w-80 rounded-full bg-cyan-500/25 blur-3xl"
      />
      <div
        aria-hidden
        className="animate-hero-brilho pointer-events-none absolute -bottom-16 -left-10 h-72 w-72 rounded-full bg-violet-600/20 blur-3xl [animation-delay:-4s]"
      />

      {imagem ? (
        <div className="relative aspect-[6/5] w-full">
          <Image
            src={imagem.src}
            alt={imagem.alt}
            fill
            priority
            sizes="(min-width: 1280px) 620px, 90vw"
            className="object-contain drop-shadow-2xl"
          />
        </div>
      ) : (
        <Holograma />
      )}
    </div>
  );
}

/** Estrelas em posições fixas (mesmas no servidor e no navegador). */
const ESTRELAS = Array.from({ length: 46 }, (_, i) => ({
  x: ((i * 9301 + 49297) % 233280) / 2332.8,
  y: ((i * 4271 + 1597) % 1000) / 10,
  grande: i % 6 === 0,
  atraso: (i % 9) * 0.45,
}));

const SELOS: {
  icon: LucideIcon;
  texto: string;
  cor: string;
  posicao: string;
  flutuacao: string;
}[] = [
  {
    icon: MessageCircle,
    texto: "WhatsApp IA",
    cor: "text-emerald-300",
    posicao: "left-0 top-0",
    flutuacao: "animate-hero-float",
  },
  {
    icon: Megaphone,
    texto: "Tráfego pago",
    cor: "text-orange-300",
    posicao: "right-0 top-0",
    flutuacao: "animate-hero-float-delayed",
  },
  {
    icon: Users,
    texto: "CRM",
    cor: "text-cyan-300",
    posicao: "left-0 top-[70%]",
    flutuacao: "animate-hero-float-delayed",
  },
  {
    icon: Workflow,
    texto: "Automação",
    cor: "text-violet-300",
    // entre a plataforma e o celular, embaixo do canto direito do painel
    posicao: "left-[60%] top-[82%]",
    flutuacao: "animate-hero-float",
  },
];

/**
 * Linhas de fluxo (quadro 600×500, o mesmo do contêiner `aspect-[6/5]`): saem
 * de cada selo — e do celular — e entram no painel, com um pulso de luz
 * correndo em direção a ele.
 */
const FLUXOS = [
  "M70 42 C 70 62, 100 58, 112 76", // WhatsApp IA → topo do painel
  "M478 30 C 440 30, 420 50, 404 80", // Tráfego pago → canto do painel
  "M70 350 C 70 330, 96 330, 108 316", // CRM → base do painel
  "M420 410 C 420 365, 392 352, 384 318", // Automação → base do painel
  "M462 240 C 448 240, 436 236, 420 232", // site no celular → painel
];

/** Composição em código (SVG + CSS), usada enquanto não há render 3D. */
function Holograma() {
  return (
    // Decorativo: o conteúdo real está no texto do hero ao lado.
    <div
      aria-hidden
      className="animate-fade-in-up relative sm:aspect-[6/5]"
      style={{ animationDelay: "120ms" }}
    >
      {/* estrelas */}
      <div className="pointer-events-none absolute inset-0 hidden sm:block">
        {ESTRELAS.map((e, i) => (
          <span
            key={i}
            className={`absolute rounded-full bg-white ${
              e.grande
                ? "h-[3px] w-[3px] shadow-[0_0_6px_rgba(186,230,253,0.9)]"
                : "h-px w-px"
            }`}
            style={{
              left: `${e.x}%`,
              top: `${e.y}%`,
              animation: e.grande
                ? `twinkle 3.5s ease-in-out ${e.atraso}s infinite`
                : undefined,
              opacity: e.grande ? undefined : 0.45,
            }}
          />
        ))}
      </div>

      {/* plataforma luminosa (vista em perspectiva) */}
      {/* centralizada sob o painel (centro em 36% da largura) */}
      <div className="pointer-events-none absolute bottom-[2%] left-[12%] hidden h-[24%] w-[48%] [perspective:900px] sm:block">
        <div className="absolute inset-0 [transform:rotateX(68deg)]">
          <div className="animate-hero-brilho absolute inset-0 rounded-[28px] bg-[radial-gradient(closest-side,rgba(34,211,238,0.45),rgba(124,58,237,0.25),transparent)] blur-md" />
          <div className="absolute inset-[6%] rounded-[24px] border border-cyan-300/40 bg-gradient-to-br from-[#0b1d3a]/80 to-[#1a1240]/80 shadow-[0_0_40px_rgba(34,211,238,0.45)]" />
          <div className="absolute inset-[18%] rounded-[20px] border-2 border-cyan-300/70 shadow-[0_0_30px_rgba(34,211,238,0.7),inset_0_0_24px_rgba(34,211,238,0.35)]" />
          <div className="absolute inset-[30%] rounded-[16px] bg-gradient-to-r from-cyan-400/50 via-sky-400/40 to-violet-500/50 blur-[2px]" />
        </div>
      </div>
      {/* feixe de luz da plataforma ao painel */}
      <div className="pointer-events-none absolute bottom-[12%] left-[36%] hidden h-[24%] w-[34%] -translate-x-1/2 bg-gradient-to-t from-cyan-400/25 via-cyan-400/5 to-transparent blur-sm sm:block" />

      {/* anel orbital com uma luz percorrendo */}
      <svg
        viewBox="0 0 600 500"
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-0 hidden h-full w-full sm:block"
      >
        <defs>
          <linearGradient id="holo-anel" x1="0" x2="1" y1="0" y2="0">
            <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.05" />
            <stop offset="45%" stopColor="#22d3ee" stopOpacity="0.9" />
            <stop offset="100%" stopColor="#8b5cf6" stopOpacity="0.15" />
          </linearGradient>
        </defs>
        <g transform="rotate(-14 300 240)">
          <ellipse
            cx="300"
            cy="240"
            rx="292"
            ry="118"
            fill="none"
            stroke="url(#holo-anel)"
            strokeWidth="6"
            opacity="0.35"
            className="blur-[3px]"
          />
          <ellipse
            cx="300"
            cy="240"
            rx="292"
            ry="118"
            fill="none"
            stroke="url(#holo-anel)"
            strokeWidth="1.6"
            vectorEffect="non-scaling-stroke"
          />
          <ellipse
            cx="300"
            cy="240"
            rx="292"
            ry="118"
            fill="none"
            stroke="#a5f3fc"
            strokeWidth="2.5"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
            className="animate-hero-fluxo"
          />
        </g>
      </svg>

      {/* painéis translúcidos atrás do principal */}
      <div className="pointer-events-none absolute left-0 top-[8%] hidden h-[32%] w-[34%] rounded-2xl border border-cyan-300/25 bg-gradient-to-br from-white/[0.08] to-white/[0.01] shadow-[0_0_30px_rgba(34,211,238,0.15)] backdrop-blur-md sm:block xl:[transform:perspective(1400px)_rotateY(-16deg)_rotateX(8deg)]" />

      {/* linhas de fluxo: selos e celular → painel */}
      <svg
        viewBox="0 0 600 500"
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-0 hidden h-full w-full sm:block"
      >
        <defs>
          <linearGradient id="holo-fluxo" x1="0" x2="1" y1="0" y2="1">
            <stop offset="0%" stopColor="#22d3ee" />
            <stop offset="100%" stopColor="#a78bfa" />
          </linearGradient>
        </defs>
        {FLUXOS.map((d, i) => (
          <g key={d}>
            <path
              d={d}
              fill="none"
              stroke="url(#holo-fluxo)"
              strokeOpacity="0.3"
              strokeWidth="1.5"
              vectorEffect="non-scaling-stroke"
            />
            <path
              d={d}
              fill="none"
              stroke="#a5f3fc"
              strokeWidth="2.5"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
              className="animate-hero-fluxo drop-shadow-[0_0_4px_rgba(165,243,252,0.9)]"
              // linhas curtas: um pulso a cada 110 (o ciclo anda 220 —
              // múltiplo exato, então o loop não "pula")
              style={{
                animationDelay: `${-i * 0.9}s`,
                strokeDasharray: "16 94",
              }}
            />
          </g>
        ))}
      </svg>

      {/* painel principal de vidro (à esquerda; a direita é do celular) */}
      <div className="relative z-10 [perspective:1600px] sm:absolute sm:left-[2%] sm:top-[14%] sm:w-[68%]">
        <div className="animate-hero-float">
          <div className="transition-transform duration-700 xl:[transform:rotateY(-16deg)_rotateX(9deg)_rotateZ(-1deg)]">
            <PainelVidro />
          </div>
        </div>
      </div>

      {/* celular com um site responsivo aberto (mockup), afastado do painel */}
      <div className="absolute right-0 top-[20%] z-20 hidden w-[23%] sm:block">
        <div className="animate-hero-float-delayed">
          <CelularSite />
        </div>
      </div>

      {/* selos de vidro */}
      {SELOS.map(({ icon: Icon, texto, cor, posicao, flutuacao }) => (
        <div key={texto} className={`absolute z-20 hidden sm:block ${posicao}`}>
          <div
            className={`${flutuacao} flex items-center gap-2 rounded-xl border border-white/15 bg-white/[0.07] px-3 py-2 shadow-[0_10px_30px_-8px_rgba(0,0,0,0.7),0_0_20px_rgba(34,211,238,0.12)] ring-1 ring-inset ring-white/[0.06] backdrop-blur-xl`}
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/15 bg-white/[0.06]">
              <Icon className={`h-3.5 w-3.5 ${cor}`} />
            </span>
            <span className="text-xs font-semibold text-white">{texto}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                               Painel de vidro                               */
/* -------------------------------------------------------------------------- */

/** Bloco de vidro do painel (fundo translúcido, borda clara). */
function Bloco({
  className = "",
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={`rounded-lg border border-white/10 bg-white/[0.045] p-2 ring-1 ring-inset ring-white/[0.03] ${className}`}
    >
      {children}
    </div>
  );
}

function PainelVidro() {
  const barras = [38, 55, 46, 72, 60, 84, 70, 92];
  return (
    // vidro denso e escuro: o que fica atrás (anel, painel) não atravessa o conteúdo
    <div className="relative overflow-hidden rounded-2xl border border-cyan-300/30 bg-[#081329]/[0.88] bg-gradient-to-br from-white/[0.10] via-white/[0.03] to-white/[0.01] text-slate-300 shadow-[0_0_0_1px_rgba(34,211,238,0.08),0_0_45px_rgba(34,211,238,0.35),0_40px_80px_-20px_rgba(0,0,0,0.8)] backdrop-blur-xl">
      {/* brilho na aresta superior */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-cyan-200/80 to-transparent" />
      {/* reflexo do vidro */}
      <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(120deg,rgba(255,255,255,0.10)_0%,rgba(255,255,255,0.02)_30%,transparent_31%)]" />

      <div className="relative flex">
        {/* menu lateral */}
        <div className="hidden w-[24%] flex-col border-r border-white/10 p-2.5 sm:flex">
          <div className="mb-3 flex items-center gap-1.5">
            <span className="h-4 w-4 rounded-md bg-gradient-to-br from-cyan-400 to-violet-500 shadow-[0_0_10px_rgba(34,211,238,0.6)]" />
            <span className="text-[9px] font-bold tracking-wide text-white">
              LeadForge
            </span>
          </div>
          {[
            { icon: LayoutDashboard, nome: "Visão geral", ativo: true },
            { icon: MessageCircle, nome: "Conversas" },
            { icon: Filter, nome: "Funil" },
            { icon: Megaphone, nome: "Campanhas" },
            { icon: Settings, nome: "Ajustes" },
          ].map(({ icon: Icon, nome, ativo }) => (
            <span
              key={nome}
              className={`mb-1 flex items-center gap-1.5 rounded-md px-1.5 py-1 text-[8px] ${
                ativo
                  ? "bg-cyan-400/15 text-cyan-200 ring-1 ring-inset ring-cyan-300/30"
                  : "text-slate-400"
              }`}
            >
              <Icon className="h-2.5 w-2.5" />
              {nome}
            </span>
          ))}
          <div className="mt-auto flex items-center gap-1.5 border-t border-white/10 pt-2">
            <span className="h-4 w-4 rounded-full bg-gradient-to-br from-slate-300 to-slate-500" />
            <span className="h-[4px] w-10 rounded bg-white/20" />
          </div>
        </div>

        <div className="min-w-0 flex-1 p-2.5">
          {/* cabeçalho */}
          <div className="mb-2.5 flex items-start justify-between">
            <div>
              <p className="text-[12px] font-semibold text-white">
                Visão geral
              </p>
              <p className="text-[7.5px] text-slate-400">
                Marketing, atendimento e vendas
              </p>
            </div>
            <span className="flex h-5 w-5 items-center justify-center rounded-md border border-white/10 bg-white/[0.05]">
              <Bell className="h-2.5 w-2.5 text-cyan-200" />
            </span>
          </div>

          <div className="grid grid-cols-3 gap-2">
            {/* contatos: barras neon + linha */}
            <Bloco className="col-span-2 border-cyan-300/25 shadow-[0_0_20px_rgba(34,211,238,0.15)]">
              <p className="mb-1 text-[8px] font-medium text-slate-300">
                Contatos
              </p>
              <svg viewBox="0 0 200 70" className="h-auto w-full">
                <defs>
                  <linearGradient id="holo-barra" x1="0" x2="0" y1="0" y2="1">
                    <stop offset="0%" stopColor="#67e8f9" />
                    <stop offset="100%" stopColor="#6366f1" stopOpacity="0.3" />
                  </linearGradient>
                </defs>
                {barras.map((h, i) => (
                  <rect
                    key={i}
                    x={8 + i * 24}
                    y={68 - h * 0.62}
                    width="9"
                    height={h * 0.62}
                    rx="2"
                    fill="url(#holo-barra)"
                  />
                ))}
                <path
                  d="M12 50 C 40 40, 60 48, 84 34 S 130 30, 150 18 S 180 14, 196 6"
                  fill="none"
                  stroke="#a5f3fc"
                  strokeWidth="1.8"
                  className="drop-shadow-[0_0_4px_rgba(165,243,252,0.9)]"
                />
              </svg>
            </Bloco>

            {/* atendimento: medidor */}
            <Bloco>
              <p className="mb-1 text-[8px] font-medium text-slate-300">
                Atendimento
              </p>
              <svg viewBox="0 0 80 50" className="mx-auto h-auto w-full">
                <path
                  d="M10 44 A30 30 0 0 1 70 44"
                  fill="none"
                  stroke="rgba(255,255,255,0.12)"
                  strokeWidth="6"
                  strokeLinecap="round"
                />
                <path
                  d="M10 44 A30 30 0 0 1 62 24"
                  fill="none"
                  stroke="#22d3ee"
                  strokeWidth="6"
                  strokeLinecap="round"
                  className="drop-shadow-[0_0_5px_rgba(34,211,238,0.9)]"
                />
                <circle cx="40" cy="44" r="2.5" fill="#fff" />
                <line
                  x1="40"
                  y1="44"
                  x2="58"
                  y2="30"
                  stroke="#fff"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
              </svg>
              <p className="text-center text-[7px] text-emerald-300">
                IA ativa
              </p>
            </Bloco>

            {/* conversão: anel */}
            <Bloco>
              <p className="mb-1 text-[8px] font-medium text-slate-300">
                Conversão
              </p>
              <svg viewBox="0 0 60 60" className="mx-auto h-12 w-12">
                <circle
                  cx="30"
                  cy="30"
                  r="21"
                  fill="none"
                  stroke="rgba(255,255,255,0.1)"
                  strokeWidth="7"
                />
                <circle
                  cx="30"
                  cy="30"
                  r="21"
                  fill="none"
                  stroke="url(#holo-barra)"
                  strokeWidth="7"
                  strokeDasharray="92 132"
                  strokeLinecap="round"
                  transform="rotate(-90 30 30)"
                  className="drop-shadow-[0_0_5px_rgba(103,232,249,0.8)]"
                />
              </svg>
            </Bloco>

            {/* campanhas: lista */}
            <Bloco>
              <p className="mb-1 text-[8px] font-medium text-slate-300">
                Campanhas
              </p>
              {["Google Ads", "Meta Ads"].map((c, i) => (
                <span
                  key={c}
                  className="mb-1 flex items-center gap-1 rounded-md bg-white/[0.04] px-1 py-1 text-[7px] text-slate-300 last:mb-0"
                >
                  <span
                    className={`h-2.5 w-2.5 rounded-[4px] ${
                      i === 0 ? "bg-cyan-400/70" : "bg-violet-400/70"
                    }`}
                  />
                  <span className="flex-1 whitespace-nowrap">{c}</span>
                </span>
              ))}
            </Bloco>

            {/* status */}
            <Bloco>
              <p className="mb-1 text-[8px] font-medium text-slate-300">
                Status
              </p>
              {[
                { nome: "WhatsApp IA", w: "w-[88%]", cor: "bg-emerald-400" },
                { nome: "CRM", w: "w-[72%]", cor: "bg-cyan-400" },
              ].map((s) => (
                <div key={s.nome} className="mb-1.5 last:mb-0">
                  <p className="flex items-center gap-1 text-[7px] text-slate-300">
                    <CheckCircle2 className="h-2 w-2 text-emerald-400" />
                    {s.nome}
                  </p>
                  <div className="mt-0.5 h-1 rounded-full bg-white/10">
                    <div
                      className={`h-full rounded-full ${s.w} ${s.cor} shadow-[0_0_6px_currentColor]`}
                    />
                  </div>
                </div>
              ))}
            </Bloco>
          </div>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                    Celular com site responsivo (mockup)                     */
/* -------------------------------------------------------------------------- */

/**
 * iPhone com aro metálico, ilha e botões, mostrando no navegador um site de
 * cliente em versão celular — o tipo de site responsivo que a LeadForge faz.
 * Endereço genérico de propósito (nenhuma empresa real).
 */
function CelularSite() {
  return (
    <div className="relative rounded-[2rem] bg-gradient-to-b from-[#7b8494] via-[#2b313c] to-[#1a1f28] p-[2.5px] shadow-[0_30px_60px_-15px_rgba(0,0,0,0.85),0_0_40px_rgba(34,211,238,0.25)]">
      {/* botões laterais */}
      <span className="absolute -left-[2px] top-[20%] h-6 w-[2.5px] rounded-l bg-[#4a515d]" />
      <span className="absolute -left-[2px] top-[31%] h-9 w-[2.5px] rounded-l bg-[#4a515d]" />
      <span className="absolute -right-[2px] top-[27%] h-12 w-[2.5px] rounded-r bg-[#4a515d]" />

      <div className="rounded-[1.85rem] bg-black p-[4px]">
        <div className="relative flex aspect-[9/19] flex-col overflow-hidden rounded-[1.6rem] bg-white">
          {/* ilha + barra de status */}
          <span className="absolute left-1/2 top-1.5 z-10 h-3 w-[34%] -translate-x-1/2 rounded-full bg-black" />
          <div className="flex items-center justify-between bg-[#f4f6fa] px-3 pb-1 pt-1.5 text-[6.5px] font-semibold text-slate-900">
            <span>9:41</span>
            <span className="flex items-center gap-[2px]">
              <Signal className="h-2 w-2" />
              <Wifi className="h-2 w-2" />
              <BatteryFull className="h-2.5 w-2.5" />
            </span>
          </div>

          {/* barra do navegador */}
          <div className="bg-[#f4f6fa] px-2 pb-1.5">
            <div className="flex items-center justify-center gap-1 rounded-md bg-slate-200/80 py-[3px] text-[6px] text-slate-600">
              <Lock className="h-[7px] w-[7px]" />
              seunegocio.com.br
            </div>
          </div>

          {/* o site */}
          <div className="relative flex-1 overflow-hidden">
            {/* menu do site */}
            <div className="flex items-center justify-between border-b border-slate-100 px-2.5 py-1.5">
              <span className="flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-full bg-gradient-to-br from-cyan-500 to-blue-600" />
                <span className="text-[7px] font-bold text-slate-900">
                  Seu Negócio
                </span>
              </span>
              <Menu className="h-2.5 w-2.5 text-slate-700" />
            </div>

            {/* hero do site */}
            <div className="bg-gradient-to-br from-[#0b1d3a] to-[#1e3a8a] px-2.5 pb-3 pt-2.5">
              <span className="mb-1.5 inline-flex items-center gap-0.5 rounded-full bg-white/15 px-1.5 py-[1px] text-[5px] font-semibold text-cyan-200">
                <Star className="h-[5px] w-[5px] fill-current" />
                Atendimento rápido
              </span>
              <p className="text-[9.5px] font-extrabold leading-tight text-white">
                Mais clientes para o seu negócio
              </p>
              <p className="mt-1 text-[5.5px] leading-snug text-white/70">
                Site rápido, fácil de achar no Google e pronto para vender.
              </p>
              <span className="mt-2 inline-block rounded-md bg-gradient-to-r from-orange-500 to-orange-400 px-2 py-[3px] text-[6px] font-bold text-white shadow">
                Pedir orçamento
              </span>
            </div>

            {/* imagem de destaque */}
            <div className="mx-2.5 -mt-1.5 h-12 rounded-lg bg-[linear-gradient(135deg,#bae6fd_0%,#7dd3fc_35%,#c4b5fd_100%)] shadow-md">
              <div className="flex h-full items-end gap-1 p-1.5">
                <span className="h-4 w-4 rounded-md bg-white/70" />
                <span className="h-1.5 w-10 rounded bg-white/70" />
              </div>
            </div>

            {/* serviços */}
            <div className="mt-2 grid grid-cols-3 gap-1 px-2.5">
              {[Globe, MessageCircle, Star].map((Icon, i) => (
                <div
                  key={i}
                  className="flex flex-col items-center gap-0.5 rounded-md border border-slate-100 bg-slate-50 py-1.5"
                >
                  <Icon className="h-2.5 w-2.5 text-blue-600" />
                  <span className="h-[3px] w-6 rounded bg-slate-300" />
                </div>
              ))}
            </div>

            {/* depoimento */}
            <div className="mx-2.5 mt-2 rounded-md border border-slate-100 p-1.5">
              <span className="mb-1 flex gap-[1px] text-amber-400">
                {Array.from({ length: 5 }).map((_, i) => (
                  <Star key={i} className="h-[5px] w-[5px] fill-current" />
                ))}
              </span>
              <span className="block h-[3px] w-full rounded bg-slate-200" />
              <span className="mt-[3px] block h-[3px] w-2/3 rounded bg-slate-200" />
            </div>

            {/* botão flutuante do WhatsApp */}
            <span className="absolute bottom-2 right-2 flex h-5 w-5 items-center justify-center rounded-full bg-emerald-500 shadow-lg">
              <MessageCircle className="h-2.5 w-2.5 text-white" />
            </span>
          </div>

          {/* barra de início */}
          <span className="absolute bottom-1 left-1/2 h-[3px] w-[34%] -translate-x-1/2 rounded-full bg-slate-900/70" />
        </div>
      </div>
    </div>
  );
}
