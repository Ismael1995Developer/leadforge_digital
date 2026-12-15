"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";

/**
 * Passo de pagamento do checkout da Ultratech. Não cobra nada aqui: pede ao
 * servidor a cobrança do pedido (`POST …/invoice`, idempotente) e segue para a
 * página de cobrança já existente (`/cobranca/<token>`), que cuida de cartão,
 * Pix, boleto, 3DS e confirmação. Nenhum valor trafega do navegador.
 */
export function UltratechCheckoutStart({ token }: { token: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/public/checkout/ultratech/${encodeURIComponent(token)}/invoice`,
        { method: "POST", headers: { "Content-Type": "application/json" } },
      );
      const json = (await response.json().catch(() => null)) as {
        chargeUrl?: string;
        error?: string;
      } | null;
      // Só segue para caminho interno da própria LeadForge.
      if (
        !response.ok ||
        !json?.chargeUrl?.startsWith("/cobranca/") ||
        json.chargeUrl.startsWith("//")
      ) {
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
    <div className="space-y-4">
      <p className="text-sm text-slate-600">
        Você escolhe a forma de pagamento (cartão, Pix ou boleto) na próxima
        tela.
      </p>
      {error && (
        <p role="alert" className="text-sm text-red-600">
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
