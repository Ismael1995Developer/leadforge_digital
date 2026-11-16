"use client";

import { useEffect, useState } from "react";

import type { PublicOffer } from "@backend/lib/saas-catalog/public-offer";
import { SAAS_PACKAGE_LABEL } from "@backend/lib/saas-catalog/labels";
import type { SignupProductKey } from "@backend/lib/saas-signup/products";

const PRODUCT_NAME: Record<SignupProductKey, string> = {
  erp_juridico: "LegisPro",
  leadforge_flow: "LeadForge Flow",
};

const brl = (cents: number) =>
  (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

const day = (date: Date) =>
  date.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

/**
 * Resumo do que está sendo contratado, visível em todas as etapas do cadastro
 * (Feature-033.B3): produto, plano, ciclo, preço e o período promocional com a
 * data de término. Preço e dias vêm da oferta PÚBLICA publicada (a mesma da
 * landing); nada é fixo aqui. A data de término é uma estimativa "se a
 * organização fosse criada hoje": a promoção só começa quando ela é criada.
 */
export function ResumoContratacao({
  productKey,
  planChoice,
  now = new Date(),
}: {
  productKey: SignupProductKey;
  /** "plus.yearly" (já validado) ou `null`. */
  planChoice: string | null;
  now?: Date;
}) {
  const [offer, setOffer] = useState<PublicOffer | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/public/saas/ofertas/${productKey}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((body: PublicOffer | null) => {
        if (!cancelled) setOffer(body);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [productKey]);

  const [code, cycle] = planChoice ? planChoice.split(".") : [];
  const pkg = offer?.packages.find((p) => p.code === code);
  const cents = pkg
    ? cycle === "yearly"
      ? pkg.yearlyCents
      : pkg.monthlyCents
    : null;
  const days = offer?.promotionDays ?? null;
  const promoEnd =
    days && days > 0 ? new Date(now.getTime() + days * 86_400_000) : null;

  return (
    <aside
      aria-label="Resumo da contratação"
      className="rounded-md border border-border bg-muted/40 p-3 text-sm"
    >
      <p className="font-medium">Você está contratando</p>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        <dt className="text-muted-foreground">Produto</dt>
        <dd>{PRODUCT_NAME[productKey]}</dd>
        {planChoice ? (
          <>
            <dt className="text-muted-foreground">Plano</dt>
            {/* Sem oferta carregada, o rótulo comercial (Basic), nunca o código. */}
            <dd>
              {pkg?.label ??
                SAAS_PACKAGE_LABEL[code as keyof typeof SAAS_PACKAGE_LABEL] ??
                code}
            </dd>
            <dt className="text-muted-foreground">Ciclo</dt>
            <dd>{cycle === "yearly" ? "Anual" : "Mensal"}</dd>
            {cents != null ? (
              <>
                <dt className="text-muted-foreground">Preço</dt>
                <dd>
                  {brl(cents)}
                  {cycle === "yearly" ? "/ano" : "/mês"}
                </dd>
              </>
            ) : null}
          </>
        ) : (
          <>
            <dt className="text-muted-foreground">Plano</dt>
            <dd>Você escolhe depois de criar a conta</dd>
          </>
        )}
        {promoEnd ? (
          <>
            <dt className="text-muted-foreground">Promoção</dt>
            <dd>
              {days} dias sem cobrança a partir da criação da organização (se
              criada hoje, até {day(promoEnd)}).
            </dd>
          </>
        ) : null}
      </dl>
      <p className="mt-2 text-xs text-muted-foreground">
        Nenhuma cobrança é feita no cadastro. O valor é confirmado pelo servidor
        quando você contratar.
      </p>
    </aside>
  );
}
