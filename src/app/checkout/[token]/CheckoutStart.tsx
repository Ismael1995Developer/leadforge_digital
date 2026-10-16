"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";

/**
 * Passo de pagamento do checkout self-service (PR 4E.4/4E.5). Não cobra nada
 * aqui: pede ao servidor a Invoice da compra (`POST …/invoice`, idempotente) e
 * segue para a página de cobrança já existente (`/cobranca/<token>`), que cuida
 * de cartão, Pix, boleto, 3DS e confirmação. Nenhum valor trafega do navegador.
 */
export function CheckoutStart({
  token,
  payerName,
  amountLabel,
}: {
  token: string;
  payerName: string | null;
  amountLabel: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/public/checkout/${encodeURIComponent(token)}/invoice`,
        { method: "POST", headers: { "Content-Type": "application/json" } },
      );
      const json = (await response.json().catch(() => null)) as {
        chargeUrl?: string;
        error?: string;
      } | null;
      if (!response.ok || !json?.chargeUrl) {
        setError(
          json?.error ?? "Não foi possível iniciar o pagamento. Tente de novo.",
        );
        setBusy(false);
        return;
      }
      window.location.assign(json.chargeUrl);
    } catch {
      setError("Erro de rede. Verifique sua conexão e tente de novo.");
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4 rounded-xl border border-white/10 bg-white/5 p-5">
      {payerName && (
        <p className="text-sm text-navy-100/70">Contratante: {payerName}</p>
      )}
      <p className="text-sm text-navy-100/60">
        Você escolhe a forma de pagamento (cartão, Pix ou boleto) na próxima
        tela. Total: <strong className="text-white">{amountLabel}</strong>.
      </p>
      {error && (
        <p role="alert" className="text-sm text-red-300">
          {error}
        </p>
      )}
      <button
        type="button"
        onClick={() => void start()}
        disabled={busy}
        className="flex w-full items-center justify-center gap-2 rounded-lg bg-orange-500 px-4 py-3 text-sm font-semibold text-white hover:bg-orange-400 disabled:opacity-60"
      >
        {busy ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" /> Preparando...
          </>
        ) : (
          "Ir para o pagamento"
        )}
      </button>
    </div>
  );
}
