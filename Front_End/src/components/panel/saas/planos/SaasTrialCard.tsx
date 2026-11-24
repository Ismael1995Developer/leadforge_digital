"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge } from "@frontend/components/ui/Badge";
import { Button } from "@frontend/components/ui/Button";
import { Card, CardContent } from "@frontend/components/ui/Card";
import { Skeleton } from "@frontend/components/ui/Skeleton";
import { Modal } from "@frontend/components/panel/Modal";
import type { TrialPolicyView } from "@backend/lib/saas-catalog/trial-policy-admin";

const fieldCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";

function when(iso: string | null) {
  return iso ? new Date(iso).toLocaleDateString("pt-BR") : "agora";
}

/** Texto único do que o próximo cadastro recebe. O número vem do servidor. */
export function trialSummary(view: TrialPolicyView): string {
  if (!view.enabled || view.effectiveDays === 0) {
    return "Desligado: quem se cadastrar não recebe período de teste.";
  }
  return `Ligado: quem se cadastrar recebe ${view.effectiveDays} dia(s) de teste.`;
}

/**
 * Período de teste de um produto (Feature-048.3). Liga, desliga e muda os dias
 * (1 a 90, limitado à versão da oferta). Vale só para cadastros NOVOS: trial
 * em andamento não muda. A tela mostra o que o servidor calculou e pede o
 * motivo, que fica no histórico.
 */
export function SaasTrialCard({
  productKey,
  productLabel,
}: {
  productKey: string;
  productLabel: string;
}) {
  const [view, setView] = useState<TrialPolicyView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [reload, setReload] = useState(0);
  const [open, setOpen] = useState(false);
  const [enabled, setEnabled] = useState(true);
  const [days, setDays] = useState("");
  const [reason, setReason] = useState("");
  const [from, setFrom] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(false);
    (async () => {
      try {
        const res = await fetch(
          `/api/painel/saas/ofertas/${productKey}/trial`,
          {
            signal: controller.signal,
          },
        );
        if (!res.ok) throw new Error("api");
        const json = (await res.json()) as TrialPolicyView;
        // Resposta fora do contrato vira erro na tela, nunca quebra a página.
        if (!json || !Array.isArray(json.history)) throw new Error("api");
        setView(json);
      } catch (e) {
        if ((e as Error).name !== "AbortError") setError(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [productKey, reload]);

  const close = useCallback(() => {
    setOpen(false);
    setReason("");
    setFrom("");
    setSaveError(null);
  }, []);

  function openModal() {
    setEnabled(view?.enabled ?? true);
    setDays(view?.durationDays ? String(view.durationDays) : "");
    setOpen(true);
  }

  const daysNumber = days.trim() === "" ? null : Number(days);
  const daysInvalid =
    enabled &&
    daysNumber !== null &&
    (!Number.isInteger(daysNumber) || daysNumber < 1 || daysNumber > 90);
  const canSave = reason.trim().length >= 10 && !daysInvalid && !saving;

  async function confirm() {
    setSaving(true);
    setSaveError(null);
    try {
      const res = await fetch(`/api/painel/saas/ofertas/${productKey}/trial`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled,
          ...(enabled ? { durationDays: daysNumber } : {}),
          reason: reason.trim(),
          ...(from ? { effectiveFrom: new Date(from).toISOString() } : {}),
        }),
      });
      if (res.ok) {
        const body = (await res.json()) as { changed: boolean };
        setDone(
          body.changed
            ? from
              ? "Mudança agendada."
              : "Política do trial atualizada."
            : "Nada mudou: o trial já estava assim.",
        );
        close();
        setReload((n) => n + 1);
        return;
      }
      const j = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      setSaveError(
        res.status === 429
          ? "Muitas tentativas. Aguarde um minuto."
          : (j?.error ?? "Não foi possível alterar agora. Tente de novo."),
      );
    } catch {
      setSaveError("Não foi possível alterar agora. Tente de novo.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-medium">Período de teste — {productLabel}</h3>
          {view ? (
            <Badge variant={view.enabled ? "success" : "default"}>
              {view.enabled ? "Ligado" : "Desligado"}
            </Badge>
          ) : null}
        </div>
        {loading ? <Skeleton className="h-10 w-full" /> : null}
        {error ? (
          <p role="alert" className="text-sm text-orange-200">
            Não foi possível carregar a política do trial.
          </p>
        ) : null}
        {done ? (
          <p role="status" className="text-sm text-emerald-200">
            {done}
          </p>
        ) : null}
        {view ? (
          <>
            <p className="text-sm">{trialSummary(view)}</p>
            <p className="text-xs text-navy-100/60">
              Vale só para cadastros novos; quem já está em teste mantém a data
              gravada.
              {view.versionDays !== null
                ? ` A versão da oferta permite até ${view.versionDays} dias.`
                : " A versão da oferta não tem período de teste."}
            </p>
            {view.pending ? (
              <p className="text-xs text-orange-200">
                Agendado para {when(view.pending.effectiveFrom)}:{" "}
                {view.pending.enabled
                  ? `ligado${view.pending.durationDays ? ` (${view.pending.durationDays} dias)` : ""}`
                  : "desligado"}
                .
              </p>
            ) : null}
            <Button type="button" size="sm" onClick={openModal}>
              Alterar
            </Button>
            {view.history.length > 0 ? (
              <details className="text-xs text-navy-100/70">
                <summary className="cursor-pointer">Histórico</summary>
                <ul className="mt-2 space-y-1">
                  {view.history.map((h) => (
                    <li key={h.seq}>
                      {when(h.createdAt)} ·{" "}
                      {h.enabled
                        ? `ligado${h.durationDays ? ` (${h.durationDays} dias)` : ""}`
                        : "desligado"}{" "}
                      · {h.reason}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </>
        ) : null}
      </CardContent>

      {open && view ? (
        <Modal
          title={`Período de teste — ${productLabel}`}
          onClose={() => (saving ? undefined : close())}
          footer={
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={saving}
                onClick={close}
              >
                Cancelar
              </Button>
              <Button
                type="button"
                disabled={!canSave}
                onClick={() => void confirm()}
              >
                Confirmar
              </Button>
            </div>
          }
        >
          <div className="space-y-4">
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Período de teste</legend>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="trial-enabled"
                  checked={enabled}
                  onChange={() => setEnabled(true)}
                />
                Ligado
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="trial-enabled"
                  checked={!enabled}
                  onChange={() => setEnabled(false)}
                />
                Desligado (o cliente paga para usar; reembolso integral em até 7
                dias do primeiro pagamento)
              </label>
            </fieldset>
            {enabled ? (
              <div className="space-y-1">
                <label htmlFor="trial-days" className="text-sm">
                  Dias de teste (1 a 90; vazio = os dias da versão)
                </label>
                <input
                  id="trial-days"
                  type="number"
                  min={1}
                  max={90}
                  className={fieldCls}
                  value={days}
                  onChange={(e) => setDays(e.target.value)}
                />
                {daysInvalid ? (
                  <p role="alert" className="text-xs text-orange-200">
                    Use um número inteiro de 1 a 90.
                  </p>
                ) : null}
              </div>
            ) : null}
            <div className="space-y-1">
              <label htmlFor="trial-from" className="text-sm">
                Vale a partir de (vazio = agora)
              </label>
              <input
                id="trial-from"
                type="datetime-local"
                className={fieldCls}
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="trial-reason" className="text-sm">
                Motivo (mínimo 10 caracteres; fica no histórico)
              </label>
              <textarea
                id="trial-reason"
                rows={2}
                maxLength={300}
                className={fieldCls}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </div>
            {saveError ? (
              <p role="alert" className="text-sm text-orange-200">
                {saveError}
              </p>
            ) : null}
          </div>
        </Modal>
      ) : null}
    </Card>
  );
}
