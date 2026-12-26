"use client";

import { brl } from "@frontend/components/flow/billing-client";

export interface AdjustmentsView {
  baseCents: number;
  discountCents: number;
  creditCents: number;
  totalCents: number;
  couponCode: string | null;
  /** Feature-078: o desconto veio do convênio, não de um cupom comum. */
  fromAgreement?: boolean;
  /** Feature-079: cobranças com desconto; `null` = enquanto durar o convênio. */
  discountCharges?: number | null;
  /** Valor da cobrança depois que o desconto acabar. */
  afterDiscountCents?: number;
}

/** Até quando o desconto vale e quanto se paga depois. */
function DiscountEnd({ a }: { a: AdjustmentsView }) {
  if (a.discountCents <= 0 || a.afterDiscountCents === undefined) return null;
  const after = `${brl(a.afterDiscountCents)} por cobrança (preço atual)`;
  const n = a.discountCharges;
  return (
    <p className="pt-1 text-xs text-zinc-600">
      {n === null || n === undefined
        ? `O desconto vale enquanto durar o convênio. Sem ele, ${after}.`
        : n === 1
          ? `O desconto vale só nesta cobrança. Depois, ${after}.`
          : `O desconto vale por ${n} cobranças, contando esta. Depois, ${after}.`}
    </p>
  );
}

/** Cupom da URL (`?cupom=`): só o formato; o servidor revalida em toda cotação. */
export function couponFromLocation(): string {
  if (typeof window === "undefined") return "";
  const raw = new URLSearchParams(window.location.search).get("cupom") ?? "";
  return /^[A-Za-z0-9_-]{3,40}$/.test(raw) ? raw.toUpperCase() : "";
}

/**
 * Campo de cupom e resumo do abatimento (Feature-038.3). A tela não calcula
 * nada: mostra o que o servidor devolveu na cotação (`adjustments`).
 */
export function CouponField(props: {
  value: string;
  applied: string | null;
  error: string | null;
  busy: boolean;
  adjustments: AdjustmentsView | null;
  onChange: (value: string) => void;
  onApply: () => void;
  onRemove: () => void;
}) {
  const { adjustments: a } = props;
  const showSummary = a && (a.discountCents > 0 || a.creditCents > 0);
  return (
    <div className="space-y-2">
      <label
        htmlFor="cupom-campo"
        className="block text-sm font-medium text-zinc-700"
      >
        Cupom ou código do convênio (opcional)
      </label>
      <div className="flex gap-2">
        <input
          id="cupom-campo"
          value={props.value}
          maxLength={40}
          autoComplete="off"
          onChange={(e) => props.onChange(e.target.value.toUpperCase())}
          disabled={props.busy || props.applied !== null}
          className="h-10 min-w-0 flex-1 rounded-md border border-zinc-300 px-3 text-sm"
        />
        {props.applied ? (
          <button
            type="button"
            onClick={props.onRemove}
            disabled={props.busy}
            className="rounded-md border border-zinc-300 px-3 text-sm"
          >
            Remover
          </button>
        ) : (
          <button
            type="button"
            onClick={props.onApply}
            disabled={props.busy || props.value.trim().length < 3}
            className="rounded-md border border-zinc-300 px-3 text-sm"
          >
            Aplicar
          </button>
        )}
      </div>
      {props.error ? (
        <p role="alert" className="text-sm text-red-700">
          {props.error}
        </p>
      ) : null}
      {showSummary ? (
        <div className="rounded-md bg-zinc-50 p-3 text-sm">
          <dl className="space-y-1">
            <div className="flex justify-between">
              <dt>Valor do plano</dt>
              <dd>{brl(a.baseCents)}</dd>
            </div>
            {a.discountCents > 0 ? (
              <div className="flex justify-between text-emerald-700">
                <dt>
                  {a.fromAgreement ? "Convênio" : "Cupom"} {a.couponCode}
                </dt>
                <dd>− {brl(a.discountCents)}</dd>
              </div>
            ) : null}
            {a.creditCents > 0 ? (
              <div className="flex justify-between text-emerald-700">
                <dt>Crédito de indicação</dt>
                <dd>− {brl(a.creditCents)}</dd>
              </div>
            ) : null}
            <div className="flex justify-between border-t border-zinc-200 pt-1 font-semibold">
              <dt>Total desta cobrança</dt>
              <dd>{brl(a.totalCents)}</dd>
            </div>
          </dl>
          <DiscountEnd a={a} />
        </div>
      ) : null}
    </div>
  );
}
