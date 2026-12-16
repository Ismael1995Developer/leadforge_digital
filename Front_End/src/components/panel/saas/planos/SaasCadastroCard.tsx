"use client";

import { useCallback, useEffect, useState } from "react";
import { usePackageLabels } from "@frontend/components/panel/saas/usePackageLabels";
import { Badge } from "@frontend/components/ui/Badge";
import { Button } from "@frontend/components/ui/Button";
import { Card, CardContent } from "@frontend/components/ui/Card";
import { Skeleton } from "@frontend/components/ui/Skeleton";
import { Modal } from "@frontend/components/panel/Modal";
import type { SignupAccessView } from "@backend/lib/saas-catalog/signup-access";

const fieldCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";

/**
 * Liga e desliga o cadastro do plano gratuito (Basic) de um produto
 * (Feature-019.4). Só afeta cadastros NOVOS: quem já é Basic não muda. A chave
 * do servidor (`SAAS_PUBLIC_SIGNUP`) continua mandando; a tela só a mostra.
 *
 * Publicar uma versão nova NÃO a coloca no ar: a landing, o checkout de quem
 * chega e o cadastro seguem na versão liberada. Quando a última publicada é
 * mais nova que a liberada, o card avisa e oferece liberar a nova (antes só
 * havia "Desligar", e o preço novo nunca chegava ao site).
 */
export function SaasCadastroCard({
  productKey,
  productLabel,
  refreshKey = 0,
}: {
  productKey: string;
  productLabel: string;
  /** Muda quando a tela publica uma versão, para reler o estado. */
  refreshKey?: number;
}) {
  const packageLabels = usePackageLabels();
  const [view, setView] = useState<SignupAccessView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [reload, setReload] = useState(0);
  const [asking, setAsking] = useState<"enable" | "disable" | null>(null);
  const [reason, setReason] = useState("");
  const [confirmCommercial, setConfirmCommercial] = useState(false);
  const [effectiveFrom, setEffectiveFrom] = useState("");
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
          `/api/painel/saas/ofertas/${productKey}/cadastro`,
          { signal: controller.signal },
        );
        if (!res.ok) throw new Error("api");
        setView((await res.json()) as SignupAccessView);
      } catch (e) {
        if ((e as Error).name !== "AbortError") setError(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [productKey, reload, refreshKey]);

  const close = useCallback(() => {
    setAsking(null);
    setReason("");
    setConfirmCommercial(false);
    setEffectiveFrom("");
    setSaveError(null);
  }, []);

  const commercial = view?.latestStage === "approved";
  /** Ligado, mas numa versão anterior à última publicada. */
  const outdated =
    view !== null &&
    view.released &&
    view.latestVersionNumber !== null &&
    view.releasedVersionNumber !== view.latestVersionNumber;

  async function confirm() {
    if (!asking) return;
    setSaving(true);
    setSaveError(null);
    try {
      const res = await fetch(
        `/api/painel/saas/ofertas/${productKey}/cadastro`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: asking,
            reason: reason.trim(),
            ...(asking === "enable" && commercial
              ? {
                  confirmCommercial,
                  ...(effectiveFrom
                    ? { effectiveFrom: new Date(effectiveFrom).toISOString() }
                    : {}),
                }
              : {}),
          }),
        },
      );
      if (res.ok) {
        const body = (await res.json()) as { changed: boolean };
        setDone(
          body.changed
            ? asking === "enable"
              ? view?.released
                ? `Versão ${view.latestVersionNumber} liberada. Landing e cadastro passam a mostrar os valores novos em até 5 minutos.`
                : "Cadastro ligado."
              : "Cadastro desligado."
            : "Nada mudou: o cadastro já estava assim.",
        );
        close();
        setReload((n) => n + 1);
        return;
      }
      setSaveError(
        res.status === 429
          ? "Muitas tentativas. Aguarde um minuto."
          : "Não foi possível alterar agora. Tente de novo.",
      );
    } catch {
      setSaveError("Não foi possível alterar agora. Tente de novo.");
    } finally {
      setSaving(false);
    }
  }

  const basic = packageLabels.free;

  return (
    <Card className="border-white/10 bg-white/5">
      <CardContent className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold">
              Cadastro do plano {basic}
            </h2>
            <p className="text-sm text-navy-100/70">
              Deixa novos clientes entrarem sozinhos no {basic} de{" "}
              {productLabel}. Quem já é {basic} não muda.
            </p>
          </div>

          {loading ? (
            <Skeleton className="h-9 w-32 bg-white/10" />
          ) : view ? (
            <div className="flex items-center gap-3">
              <Badge variant={view.released ? "success" : "default"}>
                {view.released ? "Ligado" : "Desligado"}
              </Badge>
              {outdated ? (
                <Button
                  type="button"
                  variant="primary"
                  onClick={() => {
                    setDone(null);
                    setAsking("enable");
                  }}
                >
                  Liberar versão {view.latestVersionNumber}
                </Button>
              ) : null}
              <Button
                type="button"
                variant={view.released ? "outline" : "primary"}
                disabled={!view.released && view.latestVersionNumber === null}
                onClick={() => {
                  setDone(null);
                  setAsking(view.released ? "disable" : "enable");
                }}
              >
                {view.released ? "Desligar cadastro" : "Ligar cadastro"}
              </Button>
            </div>
          ) : null}
        </div>

        {error ? (
          <div role="alert" className="space-y-2">
            <p className="text-sm text-orange-200">
              Não foi possível ler o estado do cadastro.
            </p>
            <Button
              type="button"
              variant="outline"
              className="text-orange-300"
              onClick={() => setReload((n) => n + 1)}
            >
              Tentar de novo
            </Button>
          </div>
        ) : null}

        {view && view.released && !view.serverEnabled ? (
          <p role="status" className="text-sm text-amber-200">
            Está ligado aqui, mas o servidor ainda mantém o cadastro público
            desligado (variável SAAS_PUBLIC_SIGNUP). Ninguém consegue se
            cadastrar até ela ser ativada.
          </p>
        ) : null}
        {view && !view.released && view.latestVersionNumber === null ? (
          <p role="status" className="text-sm text-navy-100/70">
            Este produto ainda não tem versão publicada para liberar.
          </p>
        ) : null}
        {view?.released ? (
          <p className="text-xs text-navy-100/60">
            Entrega a versão {view.releasedVersionNumber} da oferta.
          </p>
        ) : null}
        {outdated ? (
          <p role="status" className="text-sm text-amber-200">
            A versão {view?.latestVersionNumber} foi publicada, mas a landing, o
            checkout e o cadastro ainda mostram a versão{" "}
            {view?.releasedVersionNumber}. Os valores novos só aparecem depois
            de liberar a versão {view?.latestVersionNumber}. Quem já assina
            continua na versão que contratou.
          </p>
        ) : null}
        {done ? (
          <p role="status" className="text-sm text-emerald-300">
            {done}
          </p>
        ) : null}
      </CardContent>

      {asking && view ? (
        <Modal
          title={
            asking === "enable"
              ? view.released
                ? `Liberar a versão ${view.latestVersionNumber}?`
                : `Ligar cadastro do ${basic}?`
              : `Desligar cadastro do ${basic}?`
          }
          onClose={() => (saving ? undefined : close())}
          footer={
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={saving}
                onClick={close}
                autoFocus
              >
                Cancelar
              </Button>
              <Button
                type="button"
                variant={asking === "disable" ? "destructive" : "primary"}
                disabled={
                  saving ||
                  reason.trim().length < 10 ||
                  (asking === "enable" && commercial && !confirmCommercial)
                }
                onClick={confirm}
              >
                {saving
                  ? "Salvando…"
                  : asking === "enable"
                    ? view.released
                      ? `Liberar versão ${view.latestVersionNumber}`
                      : "Ligar cadastro"
                    : "Desligar cadastro"}
              </Button>
            </div>
          }
        >
          <div className="space-y-3 text-sm">
            <p>
              {asking === "enable"
                ? `Libera a versão ${view.latestVersionNumber} de ${productLabel} para novos cadastros no plano ${basic}.`
                : `Novos clientes deixam de conseguir se cadastrar no plano ${basic} de ${productLabel}.`}{" "}
              Quem já tem conta não é afetado.
            </p>
            {asking === "enable" && view.latestStage !== "approved" ? (
              <p role="status" className="text-amber-200">
                A versão {view.latestVersionNumber} está com valor de teste:
                enquanto ela estiver liberada, a landing mostra &quot;planos
                indisponíveis&quot;. Para o preço aparecer no site, publique com
                preço comercial.
              </p>
            ) : null}
            {asking === "enable" && commercial ? (
              <>
                <label className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    className="mt-1 h-4 w-4 accent-orange-400"
                    checked={confirmCommercial}
                    onChange={(e) => setConfirmCommercial(e.target.checked)}
                  />
                  <span>
                    Confirmo que a versão {view.latestVersionNumber} tem preço
                    comercial e que novos cadastros passam a recebê-la.
                  </span>
                </label>
                <div>
                  <label
                    htmlFor="cadastro-vigencia"
                    className="mb-1 block text-xs font-medium text-navy-100/60"
                  >
                    Vigência (opcional): até lá vale a versão atual
                  </label>
                  <input
                    id="cadastro-vigencia"
                    type="datetime-local"
                    className={fieldCls}
                    value={effectiveFrom}
                    onChange={(e) => setEffectiveFrom(e.target.value)}
                  />
                </div>
              </>
            ) : null}
            <div>
              <label
                htmlFor="cadastro-motivo"
                className="mb-1 block text-xs font-medium text-navy-100/60"
              >
                Motivo (mínimo 10 caracteres)
              </label>
              <textarea
                id="cadastro-motivo"
                className={fieldCls}
                rows={3}
                maxLength={300}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </div>
            {saveError ? (
              <p role="alert" className="text-orange-200">
                {saveError}
              </p>
            ) : null}
          </div>
        </Modal>
      ) : null}
    </Card>
  );
}
