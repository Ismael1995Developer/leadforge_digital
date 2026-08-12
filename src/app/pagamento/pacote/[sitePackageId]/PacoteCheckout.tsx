"use client";

import { useState } from "react";
import { CheckCircle2 } from "lucide-react";
import {
  CheckoutBrick,
  type CheckoutResult,
} from "@/components/pagamentos/CheckoutBrick";
import { ThreeDsChallenge } from "@/components/pagamentos/ThreeDsChallenge";
import { PendingPayment } from "@/components/pagamentos/PendingPayment";
import type { SitePackagePurchaseView } from "@/lib/sitePackages/checkout";

const STATUS_LABEL: Record<string, { text: string; cls: string }> = {
  approved: { text: "Pagamento aprovado ✅", cls: "text-emerald-300" },
  in_process: { text: "Em análise ⏳", cls: "text-amber-300" },
  pending: { text: "Pendente ⏳", cls: "text-amber-300" },
  rejected: { text: "Recusado ❌", cls: "text-red-300" },
  cancelled: { text: "Cancelado ❌", cls: "text-red-300" },
};

/** Reconstrói a mesma reference que o backend usa
 *  (`sitepkgcheckout:<clientId>:<sitePackageId>`) — ver
 *  src/lib/sitePackages/checkout.ts (não importado aqui pra não levar Prisma
 *  pro bundle do cliente). */
function sitePackageCheckoutReference(
  clientId: string,
  sitePackageId: string,
): string {
  return `sitepkgcheckout:${clientId}:${sitePackageId}`;
}

export function PacoteCheckout({ view }: { view: SitePackagePurchaseView }) {
  const [result, setResult] = useState<CheckoutResult | null>(null);

  return (
    <div className="space-y-6">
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
                className={`text-lg font-bold ${STATUS_LABEL[result.status ?? ""]?.cls ?? "text-white"}`}
              >
                {STATUS_LABEL[result.status ?? ""]?.text ?? result.status}
              </p>
              {result.statusDetail && (
                <p className="mt-1 text-xs text-navy-100/50">
                  {result.statusDetail}
                </p>
              )}
              {result.status === "approved" && (
                <div className="mt-3 flex items-start gap-2 text-sm text-navy-100/70">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                  <p>
                    Recebemos seu pagamento! Nossa equipe já foi avisada e vai
                    entrar em contato pra ativar o {view.packageName}.
                  </p>
                </div>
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
          {result.status !== "approved" && (
            <button
              type="button"
              onClick={() => setResult(null)}
              className="mt-4 rounded-lg border border-white/15 px-4 py-2 text-sm font-medium text-navy-100/70 hover:bg-white/5"
            >
              Tentar novamente
            </button>
          )}
        </div>
      ) : (
        <CheckoutBrick
          amount={view.amount}
          description={view.description}
          reference={sitePackageCheckoutReference(
            view.clientId,
            view.sitePackageId,
          )}
          space="marketing"
          payerEmail={view.payerEmail ?? undefined}
          payerDocType={view.payerDocType ?? undefined}
          payerDocNumber={view.payerDocNumber ?? undefined}
          payerName={view.payerName ?? undefined}
          payerPhone={view.payerPhone ?? undefined}
          onResult={setResult}
        />
      )}
    </div>
  );
}
