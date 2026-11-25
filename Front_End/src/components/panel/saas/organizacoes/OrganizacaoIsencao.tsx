"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge } from "@frontend/components/ui/Badge";
import { Button } from "@frontend/components/ui/Button";
import { Card, CardContent } from "@frontend/components/ui/Card";
import { Skeleton } from "@frontend/components/ui/Skeleton";
import { Modal } from "@frontend/components/panel/Modal";
import type { ExemptionView } from "@backend/lib/saas-catalog/exemption";

const fieldCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";

const day = (iso: string) =>
  new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

/** Texto do selo, com a data ou "sem prazo". */
export function exemptionBadge(view: ExemptionView): string {
  if (!view.exempt) return "";
  return view.periodEndsAt
    ? `Isento até ${day(view.periodEndsAt)}`
    : "Isento (sem prazo)";
}

/**
 * Isenção de cobrança de uma organização (Feature-048.8). O Master isenta com
 * motivo, com ou sem prazo, e desativa quando quiser. Quem paga hoje tem a
 * assinatura encerrada na hora e a cobrança recorrente cancelada: a tela avisa
 * antes e pede a confirmação. O servidor decide e responde; a tela só mostra.
 */
export function OrganizacaoIsencao({
  organizationId,
  products,
  onChanged,
}: {
  organizationId: string;
  products: { key: string; name: string }[];
  onChanged?: () => void;
}) {
  const [productKey, setProductKey] = useState(products[0]?.key ?? "");
  const [view, setView] = useState<ExemptionView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [reload, setReload] = useState(0);
  const [modal, setModal] = useState<"enable" | "disable" | null>(null);
  const [packageCode, setPackageCode] = useState<"plus" | "premium">("plus");
  const [until, setUntil] = useState("");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    if (!productKey) return;
    const controller = new AbortController();
    setLoading(true);
    setError(false);
    (async () => {
      try {
        const res = await fetch(
          `/api/painel/saas/organizacoes/${organizationId}/isencao?produto=${productKey}`,
          { signal: controller.signal },
        );
        if (!res.ok) throw new Error("api");
        const json = (await res.json()) as ExemptionView;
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
  }, [organizationId, productKey, reload]);

  const close = useCallback(() => {
    setModal(null);
    setReason("");
    setUntil("");
    setSaveError(null);
  }, []);

  async function confirm() {
    if (!modal) return;
    setSaving(true);
    setSaveError(null);
    try {
      const res = await fetch(
        `/api/painel/saas/organizacoes/${organizationId}/isencao`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            productKey,
            action: modal,
            reason: reason.trim(),
            ...(modal === "enable"
              ? {
                  packageCode,
                  periodEndsAt: until
                    ? new Date(`${until}T23:59:59`).toISOString()
                    : null,
                }
              : {}),
          }),
        },
      );
      if (res.ok) {
        const body = (await res.json()) as { changed: boolean };
        setDone(
          body.changed
            ? modal === "enable"
              ? "Isenção concedida."
              : "Isenção desativada."
            : "Nada mudou: já estava assim.",
        );
        close();
        setReload((n) => n + 1);
        onChanged?.();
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

  const reasonOk = reason.trim().length >= 10;
  const pays = Boolean(view?.hasPaidSubscription) && modal === "enable";

  return (
    <Card>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-medium">Isenção de cobrança</h3>
          {view?.exempt ? (
            <Badge variant="success">{exemptionBadge(view)}</Badge>
          ) : null}
        </div>
        {products.length > 1 ? (
          <div className="max-w-xs space-y-1">
            <label htmlFor="isencao-produto" className="text-sm">
              Produto
            </label>
            <select
              id="isencao-produto"
              className={fieldCls}
              value={productKey}
              onChange={(e) => setProductKey(e.target.value)}
            >
              {products.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        {loading ? <Skeleton className="h-10 w-full" /> : null}
        {error ? (
          <p role="alert" className="text-sm text-orange-200">
            Não foi possível carregar a isenção.
          </p>
        ) : null}
        {done ? (
          <p role="status" className="text-sm text-emerald-200">
            {done}
          </p>
        ) : null}
        {view ? (
          <>
            <p className="text-sm">
              {view.exempt
                ? `Sem cobrança, plano ${view.packageCode}${view.since ? `, desde ${day(view.since)}` : ""}. Motivo: ${view.reason ?? "—"}.`
                : "Esta organização não está isenta neste produto."}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setPackageCode(
                    view.packageCode === "premium" ? "premium" : "plus",
                  );
                  setModal("enable");
                }}
              >
                {view.exempt ? "Alterar isenção" : "Isentar de cobrança"}
              </Button>
              {view.exempt ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setModal("disable")}
                >
                  Desativar isenção
                </Button>
              ) : null}
            </div>
            {view.history.length > 0 ? (
              <details className="text-xs text-navy-100/70">
                <summary className="cursor-pointer">Histórico</summary>
                <ul className="mt-2 space-y-1">
                  {view.history.map((h, i) => (
                    <li key={`${h.createdAt}-${i}`}>
                      {day(h.createdAt)} ·{" "}
                      {h.standing === "ended" ? "encerrada" : "concedida"} ·{" "}
                      {h.packageCode}
                      {h.periodEndsAt
                        ? ` · até ${day(h.periodEndsAt)}`
                        : ""} · {h.reason ?? "sem motivo"}
                      {h.actorName ? ` · por ${h.actorName}` : ""}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </>
        ) : null}
      </CardContent>

      {modal && view ? (
        <Modal
          title={
            modal === "enable" ? "Isentar de cobrança?" : "Desativar a isenção?"
          }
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
                disabled={!reasonOk || saving}
                onClick={() => void confirm()}
              >
                {modal === "enable" ? "Isentar" : "Desativar"}
              </Button>
            </div>
          }
        >
          <div className="space-y-4">
            {pays ? (
              <p
                role="alert"
                className="rounded-lg border border-orange-400/40 bg-orange-500/10 p-3 text-sm"
              >
                Esta organização paga uma assinatura. Isentar encerra a
                assinatura agora e cancela a cobrança recorrente. Não há estorno
                automático.
              </p>
            ) : null}
            {modal === "enable" ? (
              <>
                <div className="space-y-1">
                  <label htmlFor="isencao-plano" className="text-sm">
                    Plano concedido
                  </label>
                  <select
                    id="isencao-plano"
                    className={fieldCls}
                    value={packageCode}
                    onChange={(e) =>
                      setPackageCode(e.target.value as "plus" | "premium")
                    }
                  >
                    <option value="plus">Plus</option>
                    <option value="premium">Premium</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label htmlFor="isencao-ate" className="text-sm">
                    Vale até (vazio = sem prazo)
                  </label>
                  <input
                    id="isencao-ate"
                    type="date"
                    className={fieldCls}
                    value={until}
                    onChange={(e) => setUntil(e.target.value)}
                  />
                </div>
              </>
            ) : null}
            <div className="space-y-1">
              <label htmlFor="isencao-motivo" className="text-sm">
                Motivo (mínimo 10 caracteres; fica no histórico)
              </label>
              <textarea
                id="isencao-motivo"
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
