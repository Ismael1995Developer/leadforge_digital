import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CheckCircle2, Mail, MessageCircle } from "lucide-react";
import { getInvoiceByShareToken } from "@backend/lib/cobranca";
import { CobrancaCheckout } from "@website/components/public/cobranca/CobrancaCheckout";
import { ReturnToSiteLink } from "@website/components/public/cobranca/ReturnToSiteLink";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ token: string }> };

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

const dateLabel = (value: string) =>
  new Date(value).toLocaleDateString("pt-BR", {
    timeZone: "UTC",
    day: "2-digit",
    month: "long",
    year: "numeric",
  });

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: "Pagamento",
    robots: { index: false, follow: false },
  };
}

export default async function CobrancaPage({ params }: Params) {
  const { token } = await params;
  const view = await getInvoiceByShareToken(token);
  if (!view) notFound();

  const {
    invoice,
    clientName,
    clientEmail,
    registrationPending,
    clientDocType,
    clientDocNumber,
    clientPhone,
    clientAddress,
    company,
    brandName,
    allowedMethods,
    returnUrl,
  } = view;
  const paid = invoice.status === "PAID";
  const cancelled = invoice.status === "CANCELLED";

  return (
    <main className="min-h-screen bg-slate-100 px-3 py-8 sm:px-6">
      <div className="mx-auto max-w-lg">
        <div className="mb-5 text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">
            {brandName}
          </p>
          <p className="mt-1 text-sm text-slate-600">Cobrança digital</p>
        </div>

        <div className="overflow-hidden rounded-[24px] bg-white shadow-2xl shadow-black/10">
          <div className="bg-[#031a38] p-6 text-white">
            <p className="text-xs font-semibold uppercase tracking-wide text-blue-300">
              {clientName ? `Cobrança para ${clientName}` : "Cobrança"}
            </p>
            <h1 className="mt-2 text-lg font-bold leading-snug">
              {invoice.description}
            </h1>
            <div className="mt-4 flex items-end justify-between">
              <div>
                <p className="text-[11px] uppercase tracking-wide text-blue-200/70">
                  Valor
                </p>
                <p className="text-3xl font-bold">
                  {brl.format(invoice.amount)}
                </p>
              </div>
              <div className="text-right">
                <p className="text-[11px] uppercase tracking-wide text-blue-200/70">
                  Vencimento
                </p>
                <p className="text-sm font-medium">
                  {dateLabel(invoice.dueDate)}
                </p>
              </div>
            </div>
          </div>

          <div className="p-6">
            {paid ? (
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-6 text-center">
                <CheckCircle2 className="mx-auto h-14 w-14 text-emerald-500" />
                <h2 className="mt-4 text-xl font-bold text-navy-950">
                  Pagamento confirmado
                </h2>
                <p className="mt-2 text-sm text-slate-600">
                  {registrationPending
                    ? "Pagamento confirmado. O link para completar o cadastro foi enviado no e-mail do contato."
                    : "Esta cobrança já foi paga. Obrigado!"}
                </p>
                {returnUrl && (
                  <ReturnToSiteLink returnUrl={returnUrl} status="aprovado" />
                )}
              </div>
            ) : cancelled ? (
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-6 text-center text-sm text-slate-600">
                Esta cobrança foi cancelada. Em caso de dúvida, fale com a
                gente.
              </div>
            ) : (
              <CobrancaCheckout
                invoiceId={invoice.id}
                chargeToken={token}
                amount={invoice.amount}
                description={invoice.description}
                space={invoice.space}
                payerEmail={clientEmail}
                payerDocType={clientDocType}
                payerDocNumber={clientDocNumber}
                payerName={clientName}
                payerPhone={clientPhone}
                payerAddress={clientAddress}
                allowedMethods={allowedMethods}
                returnUrl={returnUrl}
              />
            )}
          </div>
        </div>

        <div className="mt-6 space-y-2 text-center text-xs text-slate-500">
          <p className="flex items-center justify-center gap-2">
            <MessageCircle className="h-4 w-4 text-blue-600" /> {company.phone}
          </p>
          <p className="flex items-center justify-center gap-2">
            <Mail className="h-4 w-4 text-blue-600" /> {company.email}
          </p>
        </div>
      </div>
    </main>
  );
}
