"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge } from "@frontend/components/ui/Badge";
import { Button } from "@frontend/components/ui/Button";
import { Card, CardContent } from "@frontend/components/ui/Card";
import { Skeleton } from "@frontend/components/ui/Skeleton";
import { Modal } from "@frontend/components/panel/Modal";
import type {
  OfferComparison,
  OfferVersionRow,
  StoredOfferDraft,
} from "@backend/lib/saas-catalog/offer-drafts";

const brl = (cents: number | null) =>
  cents === null
    ? "—"
    : (cents / 100).toLocaleString("pt-BR", {
        style: "currency",
        currency: "BRL",
      });

const dateFmt = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleDateString("pt-BR", {
        timeZone: "America/Sao_Paulo",
      })
    : "—";

interface Props {
  productKey: string;
  productLabel: string;
  /** Muda quando a tela principal publica ou salva, para recarregar. */
  refreshKey: number;
  onPublished: (versionNumber: number) => void;
}

/**
 * Rascunho da próxima versão, comparação antes → depois e histórico de versões
 * (Feature-022.2). Só leitura e ações do rascunho: o servidor revalida tudo.
 * Preço comercial exige a confirmação marcada na tela.
 */
export function SaasOfertaRascunho({
  productKey,
  productLabel,
  refreshKey,
  onPublished,
}: Props) {
  const [draft, setDraft] = useState<StoredOfferDraft | null>(null);
  const [comparison, setComparison] = useState<OfferComparison | null>(null);
  const [versions, setVersions] = useState<OfferVersionRow[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [reload, setReload] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const [confirmCommercial, setConfirmCommercial] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setState("loading");
    (async () => {
      try {
        const base = `/api/painel/saas/ofertas/${productKey}`;
        const [d, v] = await Promise.all([
          fetch(`${base}/rascunho`, { signal: controller.signal }),
          fetch(`${base}/versoes`, { signal: controller.signal }),
        ]);
        if (!d.ok || !v.ok) throw new Error("api");
        const dBody = (await d.json()) as {
          draft: StoredOfferDraft | null;
          comparison: OfferComparison | null;
        };
        const vBody = (await v.json()) as { versions: OfferVersionRow[] };
        setDraft(dBody.draft);
        setComparison(dBody.comparison);
        setVersions(vBody.versions);
        setState("ready");
      } catch (e) {
        if ((e as Error).name !== "AbortError") setState("error");
      }
    })();
    return () => controller.abort();
  }, [productKey, refreshKey, reload]);

  const commercial = draft?.stage === "approved";

  const discard = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/painel/saas/ofertas/${productKey}/rascunho`,
        { method: "DELETE" },
      );
      if (!res.ok) throw new Error("api");
      setReload((n) => n + 1);
    } catch {
      setError("Não foi possível descartar o rascunho.");
    } finally {
      setBusy(false);
    }
  }, [productKey]);

  const publish = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/painel/saas/ofertas/${productKey}/rascunho/publicar`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ confirmCommercial }),
        },
      );
      if (res.ok) {
        const body = (await res.json()) as { versionNumber: number };
        setConfirming(false);
        setConfirmCommercial(false);
        setReload((n) => n + 1);
        onPublished(body.versionNumber);
        return;
      }
      setError(
        res.status === 409
          ? "Outra versão foi publicada. Descarte o rascunho e refaça a alteração."
          : "O servidor recusou a publicação. Confira os valores e a confirmação.",
      );
    } catch {
      setError("Não foi possível publicar agora. Tente de novo.");
    } finally {
      setBusy(false);
    }
  }, [productKey, confirmCommercial, onPublished]);

  if (state === "loading") {
    return (
      <div aria-busy="true" aria-live="polite">
        <Skeleton className="h-24 w-full bg-white/10" />
        <span className="sr-only">Carregando rascunho e histórico</span>
      </div>
    );
  }
  if (state === "error") {
    return (
      <div role="alert" className="space-y-2">
        <p className="text-sm text-orange-200">
          Não foi possível carregar o rascunho e o histórico.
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
    );
  }

  return (
    <div className="space-y-4">
      {draft && comparison ? (
        <Card className="border-orange-400/30 bg-white/5">
          <CardContent className="space-y-3 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold">
                Rascunho da versão {comparison.nextVersionNumber}
              </h2>
              <Badge variant={commercial ? "warning" : "secondary"} size="sm">
                {commercial ? "Preço comercial" : "Valor de teste"}
              </Badge>
              {comparison.stale ? (
                <Badge variant="error" size="sm">
                  Desatualizado
                </Badge>
              ) : null}
            </div>
            <p className="text-sm text-navy-100/70">
              Comparação com a versão {comparison.baseVersionNumber}. O rascunho
              não muda ninguém até ser publicado.
            </p>
            {comparison.changes.length ? (
              <ul className="list-disc space-y-1 pl-5 text-sm">
                {comparison.changes.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-navy-100/70">
                O rascunho não muda nada em relação à versão atual.
              </p>
            )}
            <p className="text-sm text-navy-100/70">
              {comparison.organizationsOnBase} organização(ões) e{" "}
              {comparison.activeSubscriptionsOnBase} assinatura(s) ativa(s)
              continuam na versão {comparison.baseVersionNumber}, com o preço
              que contrataram.
            </p>
            {error ? (
              <p role="alert" className="text-sm text-orange-200">
                {error}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                disabled={
                  busy || comparison.stale || !comparison.changes.length
                }
                onClick={() => {
                  setError(null);
                  setConfirmCommercial(false);
                  setConfirming(true);
                }}
              >
                Publicar versão {comparison.nextVersionNumber}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={discard}
              >
                Descartar rascunho
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : null}

      <Card className="border-white/10 bg-white/5">
        <CardContent className="space-y-3 p-4">
          <h2 className="text-base font-semibold">Histórico de versões</h2>
          {versions.length === 0 ? (
            <p className="text-sm text-navy-100/70">Nenhuma versão ainda.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[34rem] text-left text-sm">
                <caption className="sr-only">
                  Versões da oferta de {productLabel}
                </caption>
                <thead className="text-xs text-navy-100/60">
                  <tr>
                    <th scope="col" className="py-1 pr-3">
                      Versão
                    </th>
                    <th scope="col" className="py-1 pr-3">
                      Situação
                    </th>
                    <th scope="col" className="py-1 pr-3">
                      Plus / Premium
                    </th>
                    <th scope="col" className="py-1 pr-3">
                      Organizações
                    </th>
                    <th scope="col" className="py-1">
                      Publicada em
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {versions.map((v) => (
                    <tr key={v.versionId} className="border-t border-white/10">
                      <td className="py-2 pr-3 font-medium">
                        {v.versionNumber}
                        {v.signupDefault ? (
                          <Badge variant="success" size="sm" className="ml-2">
                            Cadastro
                          </Badge>
                        ) : null}
                      </td>
                      <td className="py-2 pr-3">
                        {!v.published
                          ? "Rascunho antigo"
                          : v.stage === "approved"
                            ? "Preço comercial"
                            : v.stage === "internal_test"
                              ? "Valor de teste"
                              : "Sem preço"}
                      </td>
                      <td className="py-2 pr-3">
                        {brl(v.prices.plus)} / {brl(v.prices.premium)}
                      </td>
                      <td className="py-2 pr-3">{v.organizations}</td>
                      <td className="py-2">{dateFmt(v.publishedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {confirming && comparison ? (
        <Modal
          title={`Publicar versão ${comparison.nextVersionNumber}`}
          onClose={() => (busy ? undefined : setConfirming(false))}
          footer={
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                autoFocus
                onClick={() => setConfirming(false)}
              >
                Cancelar
              </Button>
              <Button
                type="button"
                disabled={busy || (commercial && !confirmCommercial)}
                onClick={publish}
              >
                {busy ? "Publicando…" : "Confirmar publicação"}
              </Button>
            </div>
          }
        >
          <div className="space-y-3 text-sm">
            <p>
              A versão {comparison.nextVersionNumber} de {productLabel} será
              criada agora. Ela não migra ninguém e não abre o cadastro: isso é
              feito à parte, no cartão do cadastro.
            </p>
            <p>
              Quem já assina continua na versão {comparison.baseVersionNumber},
              com o preço contratado.
            </p>
            {commercial ? (
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  className="mt-1 h-4 w-4 accent-orange-400"
                  checked={confirmCommercial}
                  onChange={(e) => setConfirmCommercial(e.target.checked)}
                />
                <span>
                  Confirmo que estes são os preços comerciais de {productLabel}{" "}
                  e que a cobrança só passa a valer para quem contratar esta
                  versão.
                </span>
              </label>
            ) : null}
            {error ? (
              <p role="alert" className="text-orange-200">
                {error}
              </p>
            ) : null}
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
