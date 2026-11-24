"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { day, newKey, post } from "./billing-client";

/** Estados em que cancelar encerra na hora (sem período pago a preservar). */
const LATE = new Set(["past_due", "read_only", "suspended"]);

interface Result {
  outcome: string;
  status: string;
  accessUntil: string | null;
  recurrence: "stopped" | "pending" | "none";
  manualRenewal: boolean;
}

/**
 * Cancelar a assinatura e desistir do cancelamento (Feature-048.4). A tela só
 * pede e mostra: quem decide o efeito (até quando usa, se encerra na hora, se
 * há nova cobrança) é o servidor. Sem devolução proporcional; o reembolso
 * integral dos 7 primeiros dias é o botão de estorno, ao lado.
 */
export function CancelarAssinatura({
  productKey,
  status,
  periodEnd,
  onDone,
}: {
  productKey: "leadforge_flow" | "erp_juridico";
  status: string;
  periodEnd: string | null;
  onDone: () => void | Promise<void>;
}) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const late = LATE.has(status);
  const canCancel = status === "active" || late;
  const cancelled = status === "cancel_at_period_end";
  if (!canCancel && !cancelled) return null;

  async function send(path: "cancelar" | "desistir") {
    setBusy(true);
    setError(null);
    const res = await post<Result & { error?: string }>(
      `/api/saas/assinaturas/${path}`,
      { productKey, idempotencyKey: newKey() },
    );
    setBusy(false);
    if (!res.ok) {
      setError(
        res.status === 403
          ? "Ative a verificação em duas etapas na sua conta para continuar."
          : (res.data?.error ??
              "Não foi possível concluir agora. Tente de novo."),
      );
      return;
    }
    setAsking(false);
    setNote(
      path === "desistir"
        ? res.data?.manualRenewal
          ? "Cancelamento desfeito. A renovação deste cartão será cobrada por link enviado por e-mail. Para voltar ao débito automático, troque a forma de pagamento e depois escolha o cartão de novo."
          : "Cancelamento desfeito."
        : res.data?.recurrence === "pending"
          ? "Cancelamento registrado. Estamos encerrando o débito automático e avisaremos se algo precisar de ajuda."
          : "Cancelamento registrado.",
    );
    await onDone();
  }

  if (cancelled) {
    return (
      <div id="cancelar" className="space-y-2" aria-live="polite">
        <p role="status">
          Cancelamento agendado.{" "}
          {periodEnd
            ? `Você usa até ${day(periodEnd)} e não será cobrado de novo.`
            : "Você não será cobrado de novo."}
        </p>
        {note ? <p role="status">{note}</p> : null}
        {error ? (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        ) : null}
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => void send("desistir")}
        >
          Desistir do cancelamento
        </Button>
      </div>
    );
  }

  return (
    <div id="cancelar" className="space-y-2" aria-live="polite">
      {note ? <p role="status">{note}</p> : null}
      {asking ? (
        <div className="space-y-2 rounded-md border border-border p-3">
          <p className="font-medium">Cancelar a assinatura?</p>
          <p>
            {late
              ? "O pagamento está em atraso: o cancelamento encerra a assinatura agora e a cobrança em aberto deixa de valer."
              : periodEnd
                ? `Você continua usando até ${day(periodEnd)} e não será cobrado de novo.`
                : "Você continua usando até o fim do período pago e não será cobrado de novo."}{" "}
            Não há devolução proporcional; o reembolso integral só vale nos 7
            primeiros dias do primeiro pagamento.
          </p>
          {error ? (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          ) : null}
          <div className="flex gap-2">
            <Button
              type="button"
              variant="destructive"
              disabled={busy}
              onClick={() => void send("cancelar")}
            >
              Confirmar cancelamento
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setAsking(false)}
            >
              Voltar
            </Button>
          </div>
        </div>
      ) : (
        <Button type="button" variant="outline" onClick={() => setAsking(true)}>
          Cancelar assinatura
        </Button>
      )}
    </div>
  );
}
