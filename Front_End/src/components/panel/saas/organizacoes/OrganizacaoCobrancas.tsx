"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePackageLabels } from "@frontend/components/panel/saas/usePackageLabels";
import { Badge } from "@frontend/components/ui/Badge";
import { Button } from "@frontend/components/ui/Button";
import { Card, CardContent } from "@frontend/components/ui/Card";
import { Modal } from "@frontend/components/panel/Modal";
import type {
  BillingChargeRow,
  OrganizationBillingRow,
} from "@backend/lib/saas-billing/admin-billing";
import {
  SAAS_PAYMENT_METHOD_LABEL,
  type SaasPaymentMethodCode,
} from "@backend/lib/saas-billing/payment-method";
import type { SaasPackageCode } from "@backend/lib/saas-catalog/types";

const brl = (cents: number) =>
  (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const day = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat("pt-BR", {
        dateStyle: "short",
        timeZone: "America/Sao_Paulo",
      }).format(new Date(iso))
    : "—";
const when = (iso: string) =>
  new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: "America/Sao_Paulo",
  }).format(new Date(iso));

const CHARGE_STATUS: Record<string, string> = {
  open: "Em aberto",
  paid: "Paga",
  void: "Cancelada",
  expired: "Expirada",
  refunded: "Estornada",
  partially_refunded: "Estorno parcial",
  charged_back: "Chargeback",
};

const SUBSCRIPTION_STATUS: Record<string, string> = {
  pending_payment: "Aguardando pagamento",
  active: "Ativa",
  past_due: "Em atraso",
  cancel_at_period_end: "Cancelamento agendado",
  read_only: "Somente consulta",
  suspended: "Suspensa",
  ended: "Encerrada",
  refunded: "Estornada",
};

const PRODUCT_NAME: Record<string, string> = {
  erp_juridico: "LegisPro",
  leadforge_flow: "LeadForge Flow",
};

const methodLabel = (method: SaasPaymentMethodCode) =>
  SAAS_PAYMENT_METHOD_LABEL[method].replace(" (recorrente)", "");

function newKey(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID().replace(/-/g, "")
    : `${Date.now()}${Math.random().toString(36).slice(2)}`;
}

/**
 * Assinatura, cobranças e eventos de uma organização na Gestão SaaS (Feature-033.A7)
 * e o botão "Estornar" (033.A9), só para o Master. Tudo que aparece vem do
 * servidor; o estorno é pedido, aprovado e executado por ele, com motivo.
 */
export function OrganizacaoCobrancas({
  organizationId,
  reload = 0,
}: {
  organizationId: string;
  reload?: number;
}) {
  const labels = usePackageLabels();
  const [rows, setRows] = useState<OrganizationBillingRow[] | null>(null);
  const [error, setError] = useState(false);
  const [refunding, setRefunding] = useState<{
    charge: BillingChargeRow;
  } | null>(null);
  const [resending, setResending] = useState<BillingChargeRow | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);

  const base = `/api/painel/saas/organizacoes/${encodeURIComponent(organizationId)}/cobrancas`;

  useEffect(() => {
    const controller = new AbortController();
    setError(false);
    (async () => {
      try {
        const res = await fetch(base, { signal: controller.signal });
        if (!res.ok) throw new Error("api");
        const body = (await res.json()) as {
          subscriptions: OrganizationBillingRow[];
        };
        // Formato inesperado vira o estado de erro; nunca derruba a tela.
        if (!Array.isArray(body?.subscriptions)) throw new Error("formato");
        setRows(body.subscriptions);
      } catch (e) {
        if ((e as Error).name !== "AbortError") setError(true);
      }
    })();
    return () => controller.abort();
  }, [base, reload, refresh]);

  const reloadNow = useCallback(() => setRefresh((n) => n + 1), []);

  return (
    <section aria-labelledby="cobrancas-titulo" className="space-y-3">
      <h3 id="cobrancas-titulo" className="text-base font-semibold">
        Assinatura e cobranças
      </h3>
      {notice ? (
        <p role="status" className="text-sm text-emerald-300">
          {notice}
        </p>
      ) : null}
      {error ? (
        <div role="alert" className="space-y-2 text-sm">
          <p>Não foi possível carregar as cobranças.</p>
          <Button type="button" variant="outline" onClick={reloadNow}>
            Tentar de novo
          </Button>
        </div>
      ) : rows === null ? (
        <p aria-busy="true" className="text-sm text-navy-100/60">
          Carregando…
        </p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-navy-100/60">
          Nenhuma assinatura contratada ainda.
        </p>
      ) : (
        rows.map((sub) => (
          <Card key={sub.id} className="border-white/10 bg-white/5">
            <CardContent className="space-y-3 p-4 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <strong>
                  {PRODUCT_NAME[sub.productKey] ?? sub.productKey}
                </strong>
                <span>
                  {labels[sub.packageCode as SaasPackageCode] ??
                    sub.packageCode}{" "}
                  · {sub.billingCycle === "yearly" ? "anual" : "mensal"}
                </span>
                <Badge
                  variant={sub.status === "active" ? "success" : "warning"}
                >
                  {SUBSCRIPTION_STATUS[sub.status] ?? sub.status}
                </Badge>
                <span className="text-xs text-navy-100/60">
                  Forma de pagamento: {methodLabel(sub.paymentMethod)}
                </span>
              </div>
              {sub.currentPeriodEnd ? (
                <p className="text-xs text-navy-100/60">
                  Período atual até {day(sub.currentPeriodEnd)}
                </p>
              ) : null}
              <NextCharge charges={sub.charges} />

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <caption className="sr-only">Cobranças da assinatura</caption>
                  <thead className="text-navy-100/60">
                    <tr>
                      <th scope="col" className="py-1 pr-3 font-medium">
                        Vencimento
                      </th>
                      <th scope="col" className="py-1 pr-3 font-medium">
                        Valor
                      </th>
                      <th scope="col" className="py-1 pr-3 font-medium">
                        Status
                      </th>
                      <th scope="col" className="py-1 pr-3 font-medium">
                        Forma
                      </th>
                      <th scope="col" className="py-1 pr-3 font-medium">
                        Pago em
                      </th>
                      <th scope="col" className="py-1 font-medium">
                        <span className="sr-only">Ações</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {sub.charges.map((charge) => (
                      <tr key={charge.id} className="border-t border-white/10">
                        <td className="py-1 pr-3">{day(charge.dueAt)}</td>
                        <td className="py-1 pr-3 tabular-nums">
                          {brl(charge.amountCents)}
                        </td>
                        <td className="py-1 pr-3">
                          {CHARGE_STATUS[charge.status] ?? charge.status}
                          {charge.refundStatus === "failed" ? (
                            <span className="ml-1 text-amber-300">
                              (estorno falhou)
                            </span>
                          ) : null}
                        </td>
                        <td className="py-1 pr-3">
                          {methodLabel(charge.paymentMethod)}
                        </td>
                        <td className="py-1 pr-3">{day(charge.paidAt)}</td>
                        <td className="py-1">
                          <div className="flex flex-wrap items-center gap-2">
                            {charge.paidAt ? (
                              <a
                                href={`${base}/${encodeURIComponent(charge.id)}/recibo`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-orange-300 underline underline-offset-2"
                                aria-label={`Recibo em PDF do pagamento de ${day(charge.paidAt)}`}
                              >
                                Recibo
                              </a>
                            ) : null}
                            {charge.paidAt &&
                            sub.productKey === "erp_juridico" ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                aria-label={`Reenviar a confirmação do pagamento de ${day(charge.paidAt)}`}
                                onClick={() => setResending(charge)}
                              >
                                Reenviar confirmação
                              </Button>
                            ) : null}
                            {charge.status === "paid" ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                aria-label={`Estornar a cobrança de ${brl(charge.amountCents)} com vencimento em ${day(charge.dueAt)}`}
                                onClick={() => setRefunding({ charge })}
                              >
                                Estornar
                              </Button>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {sub.events.length > 0 ? (
                <details>
                  <summary className="cursor-pointer text-xs text-navy-100/70">
                    Eventos ({sub.events.length})
                  </summary>
                  <ul className="mt-2 divide-y divide-white/10 text-xs">
                    {sub.events.map((event) => (
                      <li
                        key={event.id}
                        className="flex flex-wrap justify-between gap-2 py-1"
                      >
                        <span>{event.label}</span>
                        <span className="text-navy-100/60">
                          {when(event.at)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </CardContent>
          </Card>
        ))
      )}

      {refunding ? (
        <EstornarModal
          url={`${base}/${encodeURIComponent(refunding.charge.id)}/estornar`}
          charge={refunding.charge}
          onClose={() => setRefunding(null)}
          onDone={(message) => {
            setRefunding(null);
            setNotice(message);
            reloadNow();
          }}
        />
      ) : null}
      {resending ? (
        <ReenviarModal
          url={`${base}/${encodeURIComponent(resending.id)}/reenviar-confirmacao`}
          charge={resending}
          onClose={() => setResending(null)}
          onDone={(message) => {
            setResending(null);
            setNotice(message);
            reloadNow();
          }}
        />
      ) : null}
    </section>
  );
}

/** Próxima cobrança em aberto (a de vencimento mais próximo), se houver. */
function NextCharge({ charges }: { charges: BillingChargeRow[] }) {
  const next = charges
    .filter((c) => c.status === "open")
    .sort((a, b) => a.dueAt.localeCompare(b.dueAt))[0];
  if (!next) return null;
  return (
    <p className="text-xs">
      Próxima cobrança: <strong>{brl(next.amountCents)}</strong> com vencimento
      em {day(next.dueAt)}
    </p>
  );
}

function ReenviarModal({
  url,
  charge,
  onClose,
  onDone,
}: {
  url: string;
  charge: BillingChargeRow;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: reason.trim() }),
      });
      const body = (await res.json().catch(() => null)) as {
        outcome?: string;
        attachment?: boolean;
        error?: string;
      } | null;
      if (!res.ok) {
        setError(body?.error ?? "Não foi possível reenviar agora.");
        return;
      }
      if (body?.outcome === "failed") {
        setError(
          "O envio falhou (e-mail do titular indisponível ou serviço de e-mail fora do ar). Tente de novo em instantes.",
        );
        return;
      }
      onDone(
        body?.attachment === false
          ? "Confirmação reenviada, mas sem o PDF (não foi possível gerá-lo agora)."
          : "Confirmação reenviada ao titular com o recibo em PDF.",
      );
    } catch {
      setError("Não foi possível reenviar agora.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Reenviar confirmação de pagamento"
      onClose={onClose}
      footer={
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="ghost"
            onClick={onClose}
            disabled={busy}
          >
            Cancelar
          </Button>
          <Button
            type="button"
            disabled={busy || reason.trim().length < 10}
            onClick={() => void confirm()}
          >
            {busy ? "Reenviando…" : "Reenviar e-mail"}
          </Button>
        </div>
      }
    >
      <div className="space-y-3 text-sm">
        <p>
          O titular recebe de novo o e-mail de pagamento confirmado (
          <strong>{brl(charge.amountCents)}</strong>, pago em{" "}
          {day(charge.paidAt)}) com o recibo em PDF. Esta ação fica registrada
          com o seu nome e o motivo.
        </p>
        <label htmlFor="reenvio-motivo-master" className="block text-xs">
          Motivo (mínimo 10 caracteres)
        </label>
        <textarea
          id="reenvio-motivo-master"
          rows={3}
          maxLength={300}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          className="w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40"
        />
        {error ? (
          <p role="alert" className="text-red-300">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

function EstornarModal({
  url,
  charge,
  onClose,
  onDone,
}: {
  url: string;
  charge: BillingChargeRow;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A mesma chave vale para repetir o clique (não estorna duas vezes).
  const key = useRef(`estorno-${charge.id}-${newKey()}`.slice(0, 80));

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reason: reason.trim(),
          idempotencyKey: key.current,
        }),
      });
      const body = (await res.json().catch(() => null)) as {
        outcome?: string;
        error?: string;
      } | null;
      if (!res.ok) {
        setError(body?.error ?? "Não foi possível estornar agora.");
        return;
      }
      onDone(
        body?.outcome === "confirmed"
          ? "Estorno confirmado no Mercado Pago."
          : "Estorno pedido; o Mercado Pago ainda não confirmou. Tente de novo em instantes.",
      );
    } catch {
      setError("Não foi possível estornar agora.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Estornar cobrança"
      onClose={onClose}
      footer={
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="ghost"
            onClick={onClose}
            disabled={busy}
          >
            Cancelar
          </Button>
          <Button
            type="button"
            disabled={busy || reason.trim().length < 10}
            onClick={() => void confirm()}
          >
            {busy ? "Estornando…" : `Estornar ${brl(charge.amountCents)}`}
          </Button>
        </div>
      }
    >
      <div className="space-y-3 text-sm">
        <p>
          O valor de <strong>{brl(charge.amountCents)}</strong> volta ao cliente
          pelo Mercado Pago e o direito da assinatura é recalculado. Esta ação
          fica registrada com o seu nome e o motivo.
        </p>
        <label htmlFor="estorno-motivo-master" className="block text-xs">
          Motivo (mínimo 10 caracteres)
        </label>
        <textarea
          id="estorno-motivo-master"
          rows={3}
          maxLength={500}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          className="w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40"
        />
        {error ? (
          <p role="alert" className="text-red-300">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
