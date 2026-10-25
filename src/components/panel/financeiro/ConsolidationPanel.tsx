"use client";

import { useCallback, useEffect, useState } from "react";
import { Layers } from "lucide-react";
import type {
  ConsolidationCandidate,
  ConsolidationDTO,
} from "@/lib/financeiro/consolidation";

const API = "/api/painel/financeiro/consolidacoes";

const STATUS_LABEL: Record<string, string> = {
  PENDING_APPROVAL: "Aguardando aprovação",
  APPROVED: "Aprovada — não emitida",
  REJECTED: "Recusada",
  EXPIRED: "Expirada — o estado financeiro mudou",
  EXECUTED: "Emitida",
};

const REASON_LABEL: Record<string, string> = {
  NOT_RECEIVABLE: "não é a receber",
  NOT_PENDING: "não está em aberto",
  DELETED: "excluída",
  ALREADY_CONSOLIDATED: "já consolidada",
  PARTIALLY_PAID: "pagamento parcial (fora desta fase)",
  HAS_PAYMENT: "tem pagamento",
  PAYMENT_IN_FLIGHT: "pagamento em andamento",
  RECURRING: "recorrente",
  NOT_HOURLY_BILLING: "não nasceu do fechamento por horas",
  SENSITIVE: "lançamento sensível",
  OTHER_CLIENT: "outro cliente",
};

const money = (cents: number) =>
  (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const brDate = (iso: string) =>
  `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

async function readError(res: Response, fallback: string): Promise<string> {
  try {
    const body = await res.json();
    return typeof body?.error === "string" ? body.error : fallback;
  } catch {
    return fallback;
  }
}

/**
 * Consolidação aprovada de faturas emitidas e não pagas. Nenhum valor sai
 * desta tela: ela só envia ids e vencimento; total, elegibilidade e estado
 * financeiro são recalculados no servidor. Aprovar e emitir são botões
 * separados, e a emissão pode estar desligada no ambiente.
 */
export function ConsolidationPanel({
  clientId,
  flash,
}: {
  clientId: string;
  flash: (text: string, error?: boolean) => void;
}) {
  const [items, setItems] = useState<ConsolidationDTO[]>([]);
  const [candidates, setCandidates] = useState<ConsolidationCandidate[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [dueDate, setDueDate] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`${API}?clientId=${encodeURIComponent(clientId)}`);
    if (!res.ok) return;
    const data = await res.json();
    setItems(data.items ?? []);
    setCandidates(data.candidates ?? []);
    setSelected([]);
  }, [clientId]);

  useEffect(() => {
    load();
  }, [load]);

  const post = async (url: string, payload: unknown, ok: string) => {
    setBusy(true);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        flash(await readError(res, "Não foi possível concluir."), true);
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (data?.outcome === "EXPIRED") {
        flash(
          data.reason ??
            "O estado financeiro mudou: a aprovação foi invalidada. Faça uma nova proposta.",
          true,
        );
      } else {
        flash(ok);
      }
      await load();
    } finally {
      setBusy(false);
    }
  };

  const open = items.find(
    (i) => i.status === "PENDING_APPROVAL" || i.status === "APPROVED",
  );
  const eligible = candidates.filter((c) => !c.ineligibleReason);

  if (!candidates.length && !items.length) return null;

  const act = (id: string, action: string, reason?: string) =>
    post(`${API}/${id}`, { action, ...(reason ? { reason } : {}) }, "Pronto.");

  const toggle = (id: string) =>
    setSelected((cur) =>
      cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id],
    );

  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.02] p-4">
      <p className="flex items-center gap-2 text-sm font-medium text-white">
        <Layers className="h-4 w-4" /> Consolidação de faturas em aberto
      </p>
      <p className="mb-3 text-xs text-navy-100/40">
        Junta faturas emitidas e ainda não pagas numa única cobrança. Nada muda
        até a emissão, que exige proposta aprovada por um administrador. Fatura
        com pagamento parcial não entra nesta fase.
      </p>

      {candidates.length > 0 && (
        <div className="mb-4 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase text-navy-100/50">
              <tr>
                <th className="px-2 py-1" />
                <th className="px-2 py-1">Vencimento</th>
                <th className="px-2 py-1 text-right">Valor</th>
                <th className="px-2 py-1">Situação</th>
              </tr>
            </thead>
            <tbody>
              {candidates.map((c) => (
                <tr key={c.invoiceId} className="border-t border-white/5">
                  <td className="px-2 py-1">
                    <input
                      type="checkbox"
                      aria-label={`Selecionar fatura de ${money(c.amountCents)}`}
                      disabled={Boolean(c.ineligibleReason) || Boolean(open)}
                      checked={selected.includes(c.invoiceId)}
                      onChange={() => toggle(c.invoiceId)}
                    />
                  </td>
                  <td className="px-2 py-1">{brDate(c.dueDate)}</td>
                  <td className="px-2 py-1 text-right">
                    {money(c.amountCents)}
                  </td>
                  <td className="px-2 py-1 text-xs text-navy-100/60">
                    {c.ineligibleReason
                      ? (REASON_LABEL[c.ineligibleReason] ?? c.ineligibleReason)
                      : "Elegível"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!open && eligible.length > 0 && (
            <div className="mt-3 flex flex-wrap items-end gap-3">
              <label className="text-xs text-navy-100/60">
                Vencimento da fatura consolidada
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="ml-2 rounded border border-white/10 bg-transparent px-2 py-1 text-sm"
                />
              </label>
              <button
                type="button"
                disabled={busy || selected.length < 2 || !dueDate}
                onClick={() =>
                  post(
                    API,
                    {
                      mode: "propose",
                      clientId,
                      sourceInvoiceIds: selected,
                      dueDate,
                    },
                    "Proposta criada. Nenhuma fatura foi alterada.",
                  )
                }
                className="rounded-lg bg-orange-500 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40"
              >
                Propor consolidação ({selected.length})
              </button>
            </div>
          )}
        </div>
      )}

      {items.length > 0 && (
        <ul className="space-y-2">
          {items.map((c) => (
            <li
              key={c.id}
              className="rounded-lg border border-white/10 p-3 text-sm"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-white">
                  {c.sourceInvoiceIds.length} faturas · {money(c.totalCents)} ·
                  vence {brDate(c.dueDate)}
                </span>
                <span className="text-xs text-navy-100/60">
                  {STATUS_LABEL[c.status] ?? c.status}
                  {c.revertedAt ? " · revertida" : ""}
                </span>
              </div>
              {c.status === "EXPIRED" && c.expiredReason && (
                <p className="mt-1 text-xs text-amber-200">{c.expiredReason}</p>
              )}
              <div className="mt-2 flex flex-wrap gap-2">
                {c.status === "PENDING_APPROVAL" && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => act(c.id, "approve")}
                    className="rounded border border-white/20 px-2 py-1 text-xs text-white"
                  >
                    Aprovar
                  </button>
                )}
                {(c.status === "PENDING_APPROVAL" ||
                  c.status === "APPROVED") && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => act(c.id, "reject")}
                    className="rounded border border-white/20 px-2 py-1 text-xs text-white"
                  >
                    Recusar
                  </button>
                )}
                {c.status === "APPROVED" && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => act(c.id, "execute")}
                    className="rounded bg-orange-500 px-2 py-1 text-xs font-medium text-white"
                  >
                    Emitir fatura consolidada
                  </button>
                )}
                {c.status === "EXECUTED" && !c.revertedAt && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      const reason = window.prompt(
                        "Motivo da reversão (obrigatório):",
                      );
                      if (reason?.trim()) act(c.id, "revert", reason.trim());
                    }}
                    className="rounded border border-white/20 px-2 py-1 text-xs text-white"
                  >
                    Reverter
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
