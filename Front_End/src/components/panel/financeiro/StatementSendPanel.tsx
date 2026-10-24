"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Send } from "lucide-react";
import type { StatementSendsDTO } from "@backend/lib/faturamento-horas/statement-send";

const API = "/api/painel/financeiro/faturamento-horas";

function fmt(iso: string): string {
  return new Date(iso).toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * Envio do relatório ao Client. O `requestId` só muda depois de um envio
 * concluído: duplo clique ou retry do mesmo pedido não duplicam o e-mail.
 * Enviar não gera cobrança.
 */
export function StatementSendPanel({
  runId,
  mode,
  blockedReason,
}: {
  runId: string;
  mode: "RESUMIDO" | "DETALHADO";
  /** Motivo de bloqueio decidido no servidor; null = pode enviar. */
  blockedReason: string | null;
}) {
  const [data, setData] = useState<StatementSendsDTO | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; ok: boolean } | null>(
    null,
  );
  const requestId = useRef<string>(crypto.randomUUID());

  const load = useCallback(async () => {
    const res = await fetch(`${API}/${runId}/relatorio`);
    if (res.ok) setData(await res.json());
  }, [runId]);

  useEffect(() => {
    load();
  }, [load]);

  const send = async () => {
    const sent = data?.history.find((h) => h.status === "SENT");
    if (
      sent &&
      !window.confirm(
        `Este relatório já foi enviado em ${fmt(sent.sentAt ?? sent.createdAt)}. Enviar de novo?`,
      )
    )
      return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(`${API}/${runId}/relatorio`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode, requestId: requestId.current }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({
          text: body.error ?? "Não foi possível enviar o relatório.",
          ok: false,
        });
        return;
      }
      requestId.current = crypto.randomUUID();
      const text =
        body.outcome === "QUEUED"
          ? "Relatório agendado para envio no próximo horário comercial."
          : body.outcome === "SENT"
            ? `Relatório enviado para ${body.recipient}.`
            : body.outcome === "SKIPPED"
              ? "Este envio já tinha sido registrado; nada foi duplicado."
              : "O envio falhou; a Central de E-mails vai tentar de novo.";
      setNotice({
        text,
        ok: body.outcome === "QUEUED" || body.outcome === "SENT",
      });
      await load();
    } finally {
      setBusy(false);
    }
  };

  const reason =
    blockedReason ??
    (data && !data.recipient
      ? "O cliente não tem um e-mail financeiro válido cadastrado."
      : null);

  return (
    <section className="space-y-3 rounded-xl border border-white/10 bg-white/5 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-sm">
          <p className="font-medium text-white">Enviar ao cliente</p>
          <p className="text-xs text-navy-100/60">
            Para: {data?.recipient ?? "—"} · e-mail informativo, não gera
            cobrança.
          </p>
        </div>
        <button
          type="button"
          disabled={busy || !data || Boolean(reason)}
          onClick={send}
          className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-600 px-3 py-1.5 text-sm font-medium text-white transition-colors hover:bg-cyan-500 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Send className="h-4 w-4" aria-hidden />
          {busy ? "Enviando…" : "Enviar ao cliente"}
        </button>
      </div>
      {reason && <p className="text-xs text-amber-200">{reason}</p>}
      {notice && (
        <p
          role="status"
          className={`text-xs ${notice.ok ? "text-emerald-200" : "text-amber-200"}`}
        >
          {notice.text}
        </p>
      )}
      {data && data.history.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-xs">
            <thead className="text-left text-navy-100/50">
              <tr>
                <th className="py-1.5 pr-3 font-medium">Pedido em</th>
                <th className="py-1.5 pr-3 font-medium">Por</th>
                <th className="py-1.5 pr-3 font-medium">Para</th>
                <th className="py-1.5 pr-3 font-medium">Modo</th>
                <th className="py-1.5 font-medium">Situação</th>
              </tr>
            </thead>
            <tbody>
              {data.history.map((h) => (
                <tr key={h.id} className="border-t border-white/5">
                  <td className="py-1.5 pr-3">{fmt(h.createdAt)}</td>
                  <td className="py-1.5 pr-3">{h.author ?? "—"}</td>
                  <td className="py-1.5 pr-3">{h.recipient}</td>
                  <td className="py-1.5 pr-3">
                    {h.mode === "DETALHADO" ? "Detalhado" : "Resumido"}
                  </td>
                  <td className="py-1.5">
                    {h.statusLabel}
                    {h.sentAt
                      ? ` · ${fmt(h.sentAt)}`
                      : h.status === "WAITING"
                        ? ` · ${fmt(h.scheduledFor)}`
                        : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
