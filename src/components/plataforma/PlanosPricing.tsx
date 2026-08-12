"use client";

import {
  Check,
  Star,
  ArrowRight,
  MessageCircle,
  Bot,
  BarChart3,
  Share2,
  Package,
  CheckSquare,
  KanbanSquare,
  Contact,
} from "lucide-react";
import {
  PLANOS,
  PLATAFORMA,
  precoInicial,
  FERRAMENTA_LABELS,
  type Plano,
  type FerramentaKey,
} from "../../content/plataforma";
import { trackFbqEvent, buildCheckoutUrl } from "../../lib/tracking";

const FERRAMENTA_ICON: Record<FerramentaKey, React.ElementType> = {
  whatsapp: MessageCircle,
  ia: Bot,
  conversoes: BarChart3,
  redes: Share2,
  produtos: Package,
  tarefas: CheckSquare,
  funil: KanbanSquare,
  contatos: Contact,
};

function brl(value: number): string {
  return value.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
    minimumFractionDigits: 0,
  });
}

/**
 * AddToCart antes do redirecionamento ao checkout — dispara com o plano
 * clicado e anexa fbc/fbp/UTMs capturados na sessão (ver lib/tracking/attribution)
 * à URL, já que o cadastro roda em outro subdomínio.
 */
function handlePlanoClick(
  event: React.MouseEvent<HTMLAnchorElement>,
  plano: Plano,
) {
  event.preventDefault();
  trackFbqEvent("AddToCart", {
    content_name: plano.nome,
    content_ids: [plano.id],
    content_type: "product",
    value: precoInicial(plano),
    currency: "BRL",
  });
  window.open(
    buildCheckoutUrl(plano.inscricaoUrl),
    "_blank",
    "noopener,noreferrer",
  );
}

/**
 * Grade de planos da plataforma (Operations / Growth / Presence).
 * Cada card leva ao teste grátis (link de inscrição) — foco em conversão.
 */
export function PlanosPricing() {
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      {PLANOS.map((plano) => {
        const inicial = precoInicial(plano);
        return (
          <div
            key={plano.id}
            className={`relative flex flex-col rounded-2xl border bg-white p-6 shadow-sm transition-all duration-300 hover:shadow-xl ${
              plano.destaque
                ? "border-orange-400 ring-2 ring-orange-400/30 lg:-mt-3 lg:mb-3"
                : "border-gray-200"
            }`}
          >
            {plano.selo && (
              <span
                className={`absolute -top-3 left-1/2 inline-flex -translate-x-1/2 items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold text-white shadow ${
                  plano.destaque
                    ? "bg-gradient-to-r from-orange-500 to-orange-400"
                    : "bg-navy-800"
                }`}
              >
                {plano.destaque && <Star className="h-3 w-3" />}
                {plano.selo}
              </span>
            )}

            <h3 className="text-lg font-bold text-navy-900">{plano.nome}</h3>
            <p className="mt-1 min-h-[40px] text-sm text-gray-500">
              {plano.tagline}
            </p>

            {/* Preço âncora */}
            <div className="mt-4 border-y border-gray-100 py-4">
              <div className="flex items-end gap-1">
                <span className="text-sm font-medium text-gray-500">
                  a partir de
                </span>
              </div>
              <div className="flex items-end gap-1">
                <span className="text-4xl font-extrabold text-navy-900">
                  {brl(inicial)}
                </span>
                <span className="mb-1 text-sm text-gray-500">/mês</span>
              </div>
              <p className="mt-1 text-xs text-gray-400">
                para 1 usuário · {brl(plano.precoUsuario)}/usuário + módulos
              </p>
              {plano.notaEconomia && (
                <p className="mt-2 inline-flex items-center gap-1 rounded-full bg-teal-50 px-2.5 py-1 text-xs font-semibold text-teal-700">
                  {plano.notaEconomia}
                </p>
              )}
            </div>

            {/* Módulos inclusos */}
            <ul className="mt-4 space-y-2">
              {plano.destaques.map((d) => (
                <li key={d} className="flex items-start gap-2 text-sm">
                  <Check className="mt-0.5 h-4 w-4 flex-shrink-0 text-orange-500" />
                  <span className="text-gray-700">{d}</span>
                </li>
              ))}
            </ul>

            {/* Ferramentas */}
            <div className="mt-5">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-400">
                Ferramentas incluídas
              </p>
              <div className="flex flex-wrap gap-1.5">
                {plano.ferramentas.map((f) => {
                  const Icon = FERRAMENTA_ICON[f];
                  return (
                    <span
                      key={f}
                      className="inline-flex items-center gap-1 rounded-md bg-gray-50 px-2 py-1 text-[11px] font-medium text-gray-600"
                    >
                      <Icon className="h-3 w-3 text-cyan-600" />
                      {FERRAMENTA_LABELS[f]}
                    </span>
                  );
                })}
              </div>
            </div>

            {/* Módulos e preços */}
            <div className="mt-5 rounded-lg bg-gray-50 p-3 text-xs text-gray-500">
              <p className="font-semibold text-gray-600">Composição:</p>
              <p>{brl(plano.precoUsuario)} por usuário/mês</p>
              {plano.modulos.map((m) => (
                <p key={m.label}>
                  + {m.label}: {brl(m.preco)}/mês
                </p>
              ))}
            </div>

            <a
              href={plano.inscricaoUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(event) => handlePlanoClick(event, plano)}
              className={`mt-6 inline-flex w-full items-center justify-center gap-2 rounded-lg px-5 py-3 text-sm font-semibold transition-transform hover:scale-[1.02] ${
                plano.destaque
                  ? "bg-gradient-to-r from-orange-500 to-orange-400 text-white shadow-lg"
                  : "border-2 border-navy-800 text-navy-800 hover:bg-navy-800 hover:text-white"
              }`}
            >
              Testar {PLATAFORMA.trialDias} dias grátis
              <ArrowRight className="h-4 w-4" />
            </a>
            <p className="mt-2 text-center text-xs text-gray-400">
              {PLATAFORMA.trialDias} dias grátis · não pedimos cartão de
              crédito
            </p>
          </div>
        );
      })}
    </div>
  );
}
