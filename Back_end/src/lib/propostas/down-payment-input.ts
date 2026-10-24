/**
 * Conversão entre o que o operador digita no formulário (reais / percentual,
 * texto) e o `downPayment` do snapshot comercial (centavos / basis points).
 * Só apresentação: a validação e o valor final são do servidor
 * (`resolveInitialCharge` / `assertDownPaymentFeasible`).
 */

import type { DownPayment, DownPaymentMode } from "./commercial-terms";

function parseDecimal(value: string): number {
  const n = Number(value.trim().replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) ? n : NaN;
}

export function buildDownPaymentFromForm(
  mode: DownPaymentMode,
  value: string,
  balanceDueDays: string,
): DownPayment {
  if (mode === "NONE") return { mode: "NONE" };
  const days =
    balanceDueDays.trim() === "" ? undefined : Number(balanceDueDays);
  const dueDays =
    days != null && Number.isInteger(days) && days > 0 ? days : undefined;
  const n = parseDecimal(value);
  if (mode === "FIXED") {
    return {
      mode: "FIXED",
      fixedCents: Number.isFinite(n) ? Math.round(n * 100) : 0,
      ...(dueDays != null ? { balanceDueDays: dueDays } : {}),
    };
  }
  return {
    mode: "PERCENTAGE",
    percentBps: Number.isFinite(n) ? Math.round(n * 100) : 0,
    ...(dueDays != null ? { balanceDueDays: dueDays } : {}),
  };
}

export function downPaymentToForm(dp: DownPayment | undefined): {
  mode: DownPaymentMode;
  value: string;
  balanceDueDays: string;
} {
  if (!dp || dp.mode === "NONE") {
    return { mode: "NONE", value: "", balanceDueDays: "" };
  }
  return {
    mode: dp.mode,
    value:
      dp.mode === "FIXED"
        ? String(dp.fixedCents / 100)
        : String(dp.percentBps / 100),
    balanceDueDays: dp.balanceDueDays != null ? String(dp.balanceDueDays) : "",
  };
}
