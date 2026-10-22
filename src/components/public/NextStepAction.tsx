"use client";

import { useEffect } from "react";

export interface NextStepView {
  kind: "PAYMENT" | "SIGN_CONTRACT" | "NONE";
  url: string | null;
}

/** Só caminhos relativos conhecidos — nunca um redirect aberto. */
const SAFE_STEP_URL = /^\/(cobranca|contrato)\/[A-Za-z0-9-]{8,80}$/;

export function isSafeStepUrl(url: string | null | undefined): url is string {
  return typeof url === "string" && SAFE_STEP_URL.test(url);
}

const LABEL: Record<NextStepView["kind"], string> = {
  PAYMENT: "Ir para o pagamento",
  SIGN_CONTRACT: "Assinar o contrato",
  NONE: "",
};

const HINT: Record<NextStepView["kind"], string> = {
  PAYMENT: "Você será levado ao pagamento em instantes.",
  SIGN_CONTRACT: "Você será levado ao contrato em instantes.",
  NONE: "",
};

/**
 * Próximo passo depois do aceite/assinatura: botão (sempre) e redirecionamento
 * automático (só logo após a ação do cliente, nunca ao recarregar a página —
 * no refresh o cliente vê o botão e segue quando quiser).
 */
export function NextStepAction({
  next,
  autoRedirect,
  delayMs = 2000,
}: {
  next: NextStepView | null | undefined;
  autoRedirect: boolean;
  delayMs?: number;
}) {
  const url = next && next.kind !== "NONE" ? next.url : null;
  const safe = isSafeStepUrl(url);

  useEffect(() => {
    if (!autoRedirect || !safe) return;
    const timer = window.setTimeout(() => window.location.assign(url), delayMs);
    return () => window.clearTimeout(timer);
  }, [autoRedirect, safe, url, delayMs]);

  if (!next || !safe) return null;
  return (
    <div className="mt-8 flex flex-col items-center gap-2">
      <a
        href={url}
        className="inline-flex items-center justify-center rounded-xl bg-emerald-600 px-6 py-3 text-sm font-semibold text-white shadow-lg shadow-emerald-600/20 transition hover:bg-emerald-700"
      >
        {LABEL[next.kind]}
      </a>
      {autoRedirect && (
        <p className="text-xs text-slate-500">{HINT[next.kind]}</p>
      )}
    </div>
  );
}
