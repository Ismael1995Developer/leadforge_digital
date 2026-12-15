"use client";

import { useState } from "react";
import { CheckCircle2, Clock3 } from "lucide-react";
import {
  CheckoutBrick,
  type CheckoutResult,
} from "@website/components/pagamentos/CheckoutBrick";
import { ThreeDsChallenge } from "@website/components/pagamentos/ThreeDsChallenge";
import { PendingPayment } from "@website/components/pagamentos/PendingPayment";
import { ReturnToSiteLink, returnStatusFromPayment } from "./ReturnToSiteLink";

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

export function CobrancaCheckout({
  invoiceId,
  chargeToken,
  amount,
  description,
  space,
  payerEmail,
  payerDocType,
  payerDocNumber,
  payerName,
  payerPhone,
  payerAddress,
  allowedMethods,
  returnUrl,
}: {
  allowedMethods?: string[];
  /** Cobrança do checkout da Ultratech: destino fixo do botão de volta. */
  returnUrl?: string | null;
  invoiceId: string;
  chargeToken: string;
  amount: number;
  description: string;
  space: string;
  payerEmail?: string | null;
  payerDocType?: "CPF" | "CNPJ" | null;
  payerDocNumber?: string | null;
  payerName?: string | null;
  payerPhone?: string | null;
  payerAddress?: {
    zipCode: string;
    streetName: string;
    streetNumber: string;
    neighborhood?: string;
    city: string;
    state: string;
  } | null;
}) {
  const [result, setResult] = useState<CheckoutResult | null>(null);

  const approved = result?.ok && result.status === "approved";
  // status final "ruim" (recusado/cancelado) que a order retornou com sucesso
  // (result.ok=true) — diferente de `!result.ok` (erro de rede/validação
  // antes de a order existir). Sem essa checagem específica, o cliente ficava
  // numa tela em branco: nenhuma das outras condições cobria esse caso.
  const finalized =
    result?.ok &&
    (result.status === "rejected" || result.status === "cancelled");

  if (approved) {
    return (
      <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-6 text-center">
        <CheckCircle2 className="mx-auto h-14 w-14 text-emerald-500" />
        <h2 className="mt-4 text-xl font-bold text-navy-950">
          Pagamento aprovado!
        </h2>
        <p className="mt-2 text-sm text-slate-600">
          Recebemos o pagamento de {brl.format(amount)}. Obrigado!
        </p>
        {returnUrl && (
          <ReturnToSiteLink returnUrl={returnUrl} status="aprovado" />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-5">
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

      {result && !result.ok && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {result.error}
          <button
            type="button"
            onClick={() => setResult(null)}
            className="mt-3 block rounded-lg border border-red-300 px-4 py-2 text-sm font-medium text-red-700 hover:bg-red-100"
          >
            Tentar novamente
          </button>
        </div>
      )}

      {finalized && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          <p className="font-semibold">
            {result?.status === "cancelled"
              ? "Pagamento cancelado."
              : "Pagamento recusado."}
          </p>
          <p className="mt-1 text-red-600">
            {result?.status === "cancelled"
              ? "Você pode gerar uma nova cobrança quando quiser."
              : "Verifique os dados do cartão ou tente outro meio de pagamento."}
          </p>
          <button
            type="button"
            onClick={() => setResult(null)}
            className="mt-3 block rounded-lg border border-red-300 px-4 py-2 text-sm font-medium text-red-700 hover:bg-red-100"
          >
            Tentar novamente
          </button>
        </div>
      )}

      {result?.ok && result.status === "pending" && result.id && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-5">
          <p className="flex items-center gap-2 font-semibold text-amber-700">
            <Clock3 className="h-5 w-5" /> Aguardando confirmação do pagamento
          </p>
          <div className="mt-4">
            <PendingPayment
              qrCodeBase64={result.pix?.qrCodeBase64}
              qrCode={result.pix?.qrCode}
              boletoUrl={result.boleto?.ticketUrl}
              paymentId={result.id}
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
          </div>
        </div>
      )}

      {!result && (
        <CheckoutBrick
          amount={amount}
          description={description}
          reference={`invoice:${invoiceId}`}
          chargeToken={chargeToken}
          space={space}
          payerEmail={payerEmail ?? undefined}
          payerDocType={payerDocType ?? undefined}
          payerDocNumber={payerDocNumber ?? undefined}
          payerName={payerName ?? undefined}
          payerPhone={payerPhone ?? undefined}
          payerAddress={payerAddress ?? undefined}
          allowedMethods={allowedMethods}
          onResult={setResult}
        />
      )}

      {returnUrl && (
        <ReturnToSiteLink
          returnUrl={returnUrl}
          status={returnStatusFromPayment(result?.ok ? result.status : null)}
          label={
            result
              ? "Voltar para a Ultratech"
              : "Pagar depois e voltar para a Ultratech"
          }
        />
      )}
    </div>
  );
}
