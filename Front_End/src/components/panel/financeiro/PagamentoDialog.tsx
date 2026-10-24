"use client";

import { useState } from "react";
import { Modal } from "@frontend/components/panel/Modal";
import { CurrencyInput } from "@frontend/components/panel/shared/CurrencyField";
import { currencyToNumber, formatCurrencyValue } from "@backend/lib/currency";
import { toDateInputValue } from "@backend/lib/shared/dates";
import { brl } from "@backend/lib/financeiro/format";
import {
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  type InvoiceDTO,
} from "@backend/lib/financeiro/types";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

/**
 * Diálogo do botão "Pago": data (padrão hoje), valor DESTE pagamento (padrão
 * o saldo) e forma. Valor menor que o saldo deixa o lançamento "Pendente ·
 * Parcial" — o servidor decide, isto só avisa antes.
 */
export function PagamentoDialog({
  invoice,
  onClose,
  onDone,
}: {
  invoice: InvoiceDTO;
  onClose: () => void;
  onDone: (invoice: InvoiceDTO) => void;
}) {
  const remaining = invoice.remainingAmount;
  const [paidAt, setPaidAt] = useState(() => toDateInputValue(new Date()));
  const [amount, setAmount] = useState(() => formatCurrencyValue(remaining));
  const [method, setMethod] = useState(invoice.paymentMethod ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const value = currencyToNumber(amount);
  const leftAfter = Math.round((remaining - value) * 100) / 100;
  const isPartial = value > 0 && leftAfter > 0;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!paidAt) {
      setError("Informe a data do pagamento.");
      return;
    }
    if (!(value > 0)) {
      setError("Informe o valor pago.");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(`/api/painel/financeiro/${invoice.id}/pagar`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          paidAt,
          paidAmount: value,
          paymentMethod: method || undefined,
          // O que esta tela viu já pago: um reenvio depois que o primeiro
          // entrou é recusado (409) em vez de somar duas vezes.
          expectedPaidAmount: invoice.paidAmount ?? 0,
        }),
      });
      const j = await res.json().catch(() => null);
      if (!res.ok) {
        setError(
          j?.issues?.[0]?.message ??
            j?.error ??
            "Não foi possível registrar o pagamento.",
        );
        return;
      }
      onDone(j.invoice);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title="Registrar pagamento" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div className="rounded-lg border border-white/10 bg-white/5 px-3 py-2">
          <p className="text-sm font-medium text-white">
            {invoice.description}
          </p>
          <p className="mt-0.5 text-xs text-navy-100/60">
            Total {brl.format(invoice.amount)}
            {invoice.partial &&
              ` · já pago ${brl.format(invoice.paidAmount ?? 0)} · saldo ${brl.format(remaining)}`}
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className={labelCls} htmlFor="pay-date">
              Data do pagamento *
            </label>
            <input
              id="pay-date"
              type="date"
              className={inputCls}
              value={paidAt}
              onChange={(e) => setPaidAt(e.target.value)}
            />
          </div>
          <div>
            <label className={labelCls} htmlFor="pay-amount">
              Valor pago *
            </label>
            <CurrencyInput
              id="pay-amount"
              value={amount}
              onChange={setAmount}
            />
          </div>
        </div>

        <div>
          <label className={labelCls} htmlFor="pay-method">
            Forma de pagamento
          </label>
          <select
            id="pay-method"
            className={inputCls}
            value={method}
            onChange={(e) => setMethod(e.target.value)}
          >
            <option value="" className="bg-navy-950">
              Não informada
            </option>
            {PAYMENT_METHODS.map((m) => (
              <option key={m} value={m} className="bg-navy-950">
                {PAYMENT_METHOD_LABELS[m]}
              </option>
            ))}
          </select>
        </div>

        {isPartial && (
          <p className="rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-xs text-amber-200/90">
            Pagamento parcial: o lançamento fica “Pendente · Parcial”, com saldo
            de {brl.format(leftAfter)} em aberto.
          </p>
        )}
        {error && (
          <p className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-400">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-3 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-4 py-2 text-sm font-medium text-navy-100/60 transition-colors hover:text-white"
          >
            Voltar
          </button>
          <button
            type="submit"
            disabled={saving}
            className="rounded-lg bg-gradient-to-r from-emerald-500 to-emerald-400 px-5 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-50"
          >
            {saving ? "Registrando..." : "Registrar pagamento"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
