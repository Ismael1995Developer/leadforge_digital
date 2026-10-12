import Image from "next/image";
import {
  CheckCheck,
  Filter,
  MessageCircle,
  TrendingUp,
  Workflow,
} from "lucide-react";

/**
 * Visual da primeira dobra da home: painel em perspectiva 3D com crescimento,
 * conversa no WhatsApp, funil de vendas e automação — o que a LeadForge
 * entrega, em uma composição só.
 *
 * Ilustrativo de propósito: nenhum número, porcentagem ou resultado — o site
 * não publica métrica sem fonte, período e autorização (ver `Projects.tsx`).
 *
 * Para trocar por uma ilustração 3D pronta, passe `imagem` (ex.:
 * `/imgs/hero/leadforge-3d.webp`, proporção ~1:1): ela ocupa o mesmo quadro,
 * com os mesmos brilhos de fundo.
 */
export function HeroVisual({
  imagem,
}: {
  imagem?: { src: string; alt: string } | null;
}) {
  return (
    <div className="relative mx-auto w-full max-w-[560px] [perspective:1400px]">
      {/* Brilhos de fundo */}
      <div
        aria-hidden
        className="pointer-events-none absolute -right-10 -top-10 h-72 w-72 rounded-full bg-cyan-500/25 blur-3xl"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute -bottom-12 -left-8 h-64 w-64 rounded-full bg-orange-500/20 blur-3xl"
      />

      {imagem ? (
        <div className="relative aspect-square w-full">
          <Image
            src={imagem.src}
            alt={imagem.alt}
            fill
            priority
            sizes="(min-width: 1024px) 560px, 90vw"
            className="object-contain drop-shadow-2xl"
          />
        </div>
      ) : (
        <Composicao />
      )}
    </div>
  );
}

/** Composição em código (SVG + CSS), usada enquanto não há ilustração 3D. */
function Composicao() {
  return (
    // Decorativo: o conteúdo real está no texto do hero ao lado.
    <div aria-hidden className="relative py-6 sm:py-10">
      {/* Painel principal, inclinado em 3D no desktop */}
      <div className="relative rounded-2xl border border-white/10 bg-gradient-to-br from-white/[0.10] to-white/[0.03] p-5 shadow-2xl shadow-black/40 backdrop-blur-xl transition-transform duration-700 xl:[transform:rotateY(-14deg)_rotateX(8deg)]">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-red-400/70" />
            <span className="h-2.5 w-2.5 rounded-full bg-amber-300/70" />
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-400/70" />
          </div>
          <span className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[11px] font-medium text-navy-100/80">
            Visão geral do negócio
          </span>
        </div>

        <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-white">
          <TrendingUp className="h-4 w-4 text-cyan-300" />
          Contatos ao longo dos meses
        </div>

        <svg viewBox="0 0 320 130" className="h-auto w-full">
          <defs>
            <linearGradient id="hero-area" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.45" />
              <stop offset="100%" stopColor="#22d3ee" stopOpacity="0" />
            </linearGradient>
            <linearGradient id="hero-linha" x1="0" x2="1" y1="0" y2="0">
              <stop offset="0%" stopColor="#22d3ee" />
              <stop offset="100%" stopColor="#fb923c" />
            </linearGradient>
          </defs>
          {[30, 60, 90].map((y) => (
            <line
              key={y}
              x1="0"
              x2="320"
              y1={y}
              y2={y}
              stroke="white"
              strokeOpacity="0.07"
            />
          ))}
          <path
            d="M0 112 C 40 108, 60 96, 90 92 S 140 82, 170 66 S 230 52, 260 34 S 300 18, 320 12 L 320 130 L 0 130 Z"
            fill="url(#hero-area)"
          />
          <path
            d="M0 112 C 40 108, 60 96, 90 92 S 140 82, 170 66 S 230 52, 260 34 S 300 18, 320 12"
            fill="none"
            stroke="url(#hero-linha)"
            strokeWidth="3"
            strokeLinecap="round"
          />
          {[
            [90, 92],
            [170, 66],
            [260, 34],
          ].map(([x, y]) => (
            <circle
              key={x}
              cx={x}
              cy={y}
              r="4.5"
              fill="#0f172a"
              stroke="#22d3ee"
              strokeWidth="2.5"
            />
          ))}
          <circle
            cx="320"
            cy="12"
            r="5.5"
            fill="#fb923c"
            stroke="#fff"
            strokeWidth="2"
          />
        </svg>

        {/* Com os cartões flutuantes (sm+), o funil cobre o canto esquerdo:
            "Leads" sai (o funil já mostra os leads) e o resto vai à direita. */}
        <div className="mt-4 grid grid-cols-3 gap-3 sm:ml-auto sm:w-[60%] sm:grid-cols-2">
          {[
            { nome: "Leads", barras: [40, 55, 70, 90], soCelular: true },
            { nome: "Atendimentos", barras: [50, 45, 70, 80] },
            { nome: "Vendas", barras: [30, 45, 55, 75] },
          ].map((kpi) => (
            <div
              key={kpi.nome}
              className={`rounded-xl border border-white/10 bg-white/[0.04] p-3 ${
                kpi.soCelular ? "sm:hidden" : ""
              }`}
            >
              <p className="text-[11px] font-medium text-navy-100/70">
                {kpi.nome}
              </p>
              <div className="mt-2 flex h-8 items-end gap-1">
                {kpi.barras.map((h, i) => (
                  <span
                    key={i}
                    style={{ height: `${h}%` }}
                    className={`w-full rounded-sm ${
                      i === kpi.barras.length - 1
                        ? "bg-gradient-to-t from-orange-500 to-orange-300"
                        : "bg-cyan-400/40"
                    }`}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Conversa no WhatsApp — à frente, canto superior direito */}
      <div className="absolute -right-2 top-0 hidden w-60 sm:block xl:-right-8">
        <div className="animate-hero-float rounded-2xl border border-white/15 bg-navy-950/90 p-4 shadow-2xl shadow-black/50 backdrop-blur-xl">
          <div className="mb-3 flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-500">
              <MessageCircle className="h-4 w-4 text-white" />
            </span>
            <div>
              <p className="text-xs font-semibold text-white">WhatsApp</p>
              <p className="text-[10px] text-emerald-300">
                Atendimento automático
              </p>
            </div>
          </div>
          <p className="mb-2 w-fit max-w-[85%] rounded-xl rounded-tl-sm bg-white/10 px-3 py-2 text-[11px] text-white/90">
            Olá! Queria um orçamento.
          </p>
          <p className="ml-auto flex w-fit max-w-[90%] items-end gap-1 rounded-xl rounded-tr-sm bg-emerald-600/80 px-3 py-2 text-[11px] text-white">
            Claro! Já te passo as opções.
            <CheckCheck className="h-3.5 w-3.5 shrink-0 text-cyan-200" />
          </p>
        </div>
      </div>

      {/* Funil de vendas (CRM) — canto inferior esquerdo */}
      <div className="absolute -bottom-2 -left-4 hidden w-56 sm:block xl:-left-10">
        <div className="animate-hero-float-delayed rounded-2xl border border-white/15 bg-navy-950/90 p-4 shadow-2xl shadow-black/50 backdrop-blur-xl">
          <p className="mb-3 flex items-center gap-2 text-xs font-semibold text-white">
            <Filter className="h-3.5 w-3.5 text-orange-300" />
            Funil de vendas
          </p>
          {[
            { etapa: "Novo lead", largura: "100%" },
            { etapa: "Em atendimento", largura: "78%" },
            { etapa: "Proposta", largura: "56%" },
            { etapa: "Venda", largura: "38%" },
          ].map((e, i) => (
            <div key={e.etapa} className="mb-1.5 last:mb-0">
              <div className="mb-0.5 text-[10px] text-navy-100/70">
                {e.etapa}
              </div>
              <div className="h-1.5 rounded-full bg-white/10">
                <div
                  style={{ width: e.largura }}
                  className={`h-full rounded-full ${
                    i === 3
                      ? "bg-gradient-to-r from-orange-500 to-orange-300"
                      : "bg-gradient-to-r from-cyan-500 to-cyan-300"
                  }`}
                />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Selo de automação — canto superior esquerdo */}
      <div className="absolute -top-3 left-6 hidden items-center gap-2 rounded-full border border-white/15 bg-navy-950/90 px-3 py-1.5 text-[11px] font-semibold text-white shadow-xl backdrop-blur-xl sm:flex">
        <Workflow className="h-3.5 w-3.5 text-cyan-300" />
        Automação e CRM
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
      </div>
    </div>
  );
}
