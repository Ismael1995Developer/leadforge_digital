"use client";

import { useState } from "react";
import {
  CheckoutBrick,
  type CheckoutResult,
} from "@website/components/pagamentos/CheckoutBrick";
import { ThreeDsChallenge } from "@website/components/pagamentos/ThreeDsChallenge";
import { PendingPayment } from "@website/components/pagamentos/PendingPayment";

const AMOUNT = 10; // R$ 10,00 — item de teste fixo
const DESCRIPTION = "Pagamento de teste — LeadForge";

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

// Rótulos amigáveis por status do Mercado Pago.
const STATUS_LABEL: Record<string, { text: string; cls: string }> = {
  approved: { text: "Aprovado ✅", cls: "text-emerald-300" },
  in_process: { text: "Em análise ⏳", cls: "text-amber-300" },
  pending: { text: "Pendente ⏳", cls: "text-amber-300" },
  rejected: { text: "Recusado ❌", cls: "text-red-300" },
  cancelled: { text: "Cancelado ❌", cls: "text-red-300" },
};

export function CheckoutTeste() {
  const [result, setResult] = useState<CheckoutResult | null>(null);

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-white/10 bg-white/5 p-4">
        <div className="flex items-center justify-between">
          <span className="text-sm text-navy-100/70">
            Produto de teste (fixo)
          </span>
          <span className="text-lg font-bold">{brl.format(AMOUNT)}</span>
        </div>
      </div>

      {result?.ok && result.threeDs?.url && result.id && (
        <ThreeDsChallenge
          url={result.threeDs.url}
          paymentId={result.id}
          onResolved={(r) =>
            setResult((prev) =>
              prev
                ? {
                    ...prev,
                    status: r.status,
                    statusDetail: r.statusDetail,
                    method: r.method ?? prev.method,
                    threeDs: null,
                  }
                : prev,
            )
          }
          onTimeout={() =>
            setResult((prev) =>
              prev
                ? { ...prev, status: "rejected", statusDetail: "3ds_timeout" }
                : prev,
            )
          }
        />
      )}

      {result ? (
        <div className="rounded-xl border border-white/10 bg-white/5 p-5">
          {result.ok ? (
            <>
              <p
                className={`text-lg font-bold ${
                  STATUS_LABEL[result.status ?? ""]?.cls ?? "text-white"
                }`}
              >
                {STATUS_LABEL[result.status ?? ""]?.text ?? result.status}
              </p>
              {result.statusDetail && (
                <p className="mt-1 text-xs text-navy-100/50">
                  {result.statusDetail}
                </p>
              )}
              {result.status === "pending" && result.id && (
                <PendingPayment
                  qrCodeBase64={result.pix?.qrCodeBase64}
                  qrCode={result.pix?.qrCode}
                  boletoUrl={result.boleto?.ticketUrl}
                  paymentId={result.id}
                  dark
                  onConfirmed={(r) =>
                    setResult((prev) =>
                      prev
                        ? {
                            ...prev,
                            status: r.status,
                            statusDetail: r.statusDetail,
                            method: r.method ?? prev.method,
                          }
                        : prev,
                    )
                  }
                />
              )}
            </>
          ) : (
            <p className="text-red-300">{result.error}</p>
          )}
          <button
            type="button"
            onClick={() => setResult(null)}
            className="mt-4 rounded-lg border border-white/15 px-4 py-2 text-sm font-medium text-navy-100/70 hover:bg-white/5"
          >
            Fazer outro pagamento
          </button>
        </div>
      ) : (
        <CheckoutBrick
          amount={AMOUNT}
          description={DESCRIPTION}
          reference="teste"
          space="marketing"
          onResult={setResult}
        />
      )}
    </div>
  );
}
