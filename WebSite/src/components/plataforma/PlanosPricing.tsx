"use client";

import { Check, Star, ArrowRight } from "lucide-react";
import { PLATAFORMA } from "../../content/plataforma";
import { trackFbqEvent } from "@backend/lib/tracking";
import { SitePackageCtaButton } from "../shared/SitePackageCtaButton";
import type { PublicSitePackageDTO } from "@backend/lib/sitePackages/types";

function brl(value: number): string {
  return value.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
    minimumFractionDigits: 0,
  });
}

/** AddToCart antes de abrir o formulário de captura — mesmo instante em que
 *  antes disparava junto do redirecionamento direto pro checkout externo. */
function trackAddToCart(pkg: PublicSitePackageDTO) {
  trackFbqEvent("AddToCart", {
    content_name: pkg.name,
    content_ids: [pkg.id],
    content_type: "product",
    value: pkg.price ?? 0,
    currency: "BRL",
  });
}

/**
 * Grade de planos da plataforma (Operations / Growth / Presence) — dados
 * administráveis via painel (Comercial > Combos Site). Cada card abre o
 * formulário de captura antes de seguir o fluxo original do botão (trial no
 * subdomínio crm.leadforgedigital.com.br).
 */
export function PlanosPricing({
  sitePackages,
}: {
  sitePackages: PublicSitePackageDTO[];
}) {
  if (sitePackages.length === 0) return null;

  return (
    <div className="grid items-stretch gap-6 lg:grid-cols-3">
      {sitePackages.map((pkg) => {
        const trialDays = pkg.trialDays ?? PLATAFORMA.trialDias;
        return (
          <div
            key={pkg.id}
            className={`relative flex flex-col rounded-2xl border bg-white p-6 shadow-sm transition-all duration-300 hover:shadow-xl ${
              pkg.highlighted
                ? "border-orange-400 ring-2 ring-orange-400/30 lg:-mt-3 lg:mb-3"
                : "border-gray-200"
            }`}
          >
            {pkg.badge && (
              <span
                className={`absolute -top-3 left-1/2 inline-flex -translate-x-1/2 items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold text-white shadow ${
                  pkg.highlighted
                    ? "bg-gradient-to-r from-orange-500 to-orange-400"
                    : "bg-navy-800"
                }`}
              >
                {pkg.highlighted && <Star className="h-3 w-3" />}
                {pkg.badge}
              </span>
            )}

            <h3 className="text-lg font-bold text-navy-900">{pkg.name}</h3>
            {pkg.shortDescription && (
              <p className="mt-1 min-h-[40px] text-sm text-gray-500">
                {pkg.shortDescription}
              </p>
            )}

            {/* Preço âncora */}
            <div className="mt-4 border-y border-gray-100 py-4">
              {pkg.price != null ? (
                <>
                  <div className="flex items-end gap-1">
                    <span className="text-sm font-medium text-gray-500">
                      a partir de
                    </span>
                  </div>
                  <div className="flex items-end gap-1">
                    <span className="text-4xl font-extrabold text-navy-900">
                      {brl(pkg.price)}
                    </span>
                    <span className="mb-1 text-sm text-gray-500">/mês</span>
                  </div>
                  {pkg.priceNote && (
                    <p className="mt-1 text-xs text-gray-400">
                      {pkg.priceNote}
                    </p>
                  )}
                </>
              ) : (
                <p className="text-sm font-medium text-gray-500">
                  Sob consulta
                </p>
              )}
            </div>

            {/* Conteúdo variável (benefícios, ferramentas, composição) —
                cresce para empurrar o CTA para o rodapé do card, alinhando
                os botões entre os planos mesmo com listas de tamanhos
                diferentes. */}
            <div className="flex-1">
              {/* Benefícios */}
              {pkg.benefits.length > 0 && (
                <ul className="mt-4 space-y-2">
                  {pkg.benefits.map((d) => (
                    <li key={d} className="flex items-start gap-2 text-sm">
                      <Check className="mt-0.5 h-4 w-4 flex-shrink-0 text-orange-500" />
                      <span className="text-gray-700">{d}</span>
                    </li>
                  ))}
                </ul>
              )}

              {/* Ferramentas */}
              {pkg.tools.length > 0 && (
                <div className="mt-5">
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-400">
                    Ferramentas incluídas
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {pkg.tools.map((t) => (
                      <span
                        key={t}
                        className="inline-flex items-center gap-1 rounded-md bg-gray-50 px-2 py-1 text-[11px] font-medium text-gray-600"
                      >
                        <Check className="h-3 w-3 text-cyan-600" />
                        {t}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Composição do preço */}
              {pkg.composition.length > 0 && (
                <div className="mt-5 rounded-lg bg-gray-50 p-3 text-xs text-gray-500">
                  <p className="font-semibold text-gray-600">Composição:</p>
                  {pkg.pricePerUser != null && (
                    <p>{brl(pkg.pricePerUser)} por usuário/mês</p>
                  )}
                  {pkg.composition.map((c) => (
                    <p key={c.label}>
                      + {c.label}: {brl(c.value)}/mês
                    </p>
                  ))}
                </div>
              )}
            </div>

            <div className="mt-6">
              <SitePackageCtaButton
                pkg={pkg}
                origin="PlanosPricing"
                onClick={() => trackAddToCart(pkg)}
                className={`inline-flex w-full items-center justify-center gap-2 rounded-lg px-5 py-3 text-sm font-semibold transition-transform hover:scale-[1.02] ${
                  pkg.highlighted
                    ? "bg-gradient-to-r from-orange-500 to-orange-400 text-white shadow-lg"
                    : "border-2 border-navy-800 text-navy-800 hover:bg-navy-800 hover:text-white"
                }`}
              >
                {pkg.ctaLabel}
                <ArrowRight className="h-4 w-4" />
              </SitePackageCtaButton>
              {pkg.ctaType === "TRIAL" && (
                <p className="mt-2 text-center text-xs text-gray-400">
                  {trialDays} dias grátis · não pedimos cartão de crédito
                </p>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
