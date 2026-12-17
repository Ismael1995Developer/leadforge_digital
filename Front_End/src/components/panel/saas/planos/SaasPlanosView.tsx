"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { usePackageLabels } from "@frontend/components/panel/saas/usePackageLabels";
import { Button } from "@frontend/components/ui/Button";
import { Card, CardContent } from "@frontend/components/ui/Card";
import { Skeleton } from "@frontend/components/ui/Skeleton";
import { SaasPlanoNome } from "./SaasPlanoNome";
import { SaasExtrasSection } from "./SaasExtrasSection";
import { SaasServicosSection } from "./SaasServicosSection";
import { SaasCadastroCard } from "./SaasCadastroCard";
import { SaasTrialCard } from "./SaasTrialCard";
import { SaasLandingVideosCard } from "./SaasLandingVideosCard";
import { SaasOfertaRascunho } from "./SaasOfertaRascunho";
import { Modal } from "@frontend/components/panel/Modal";
import { CurrencyInput } from "@frontend/components/panel/shared/CurrencyField";
import { currencyToNumber, formatCurrencyValue } from "@backend/lib/currency";
import { metricLabel, moduleLabel } from "@backend/lib/saas-catalog/labels";
import type { OfferDraftView } from "@backend/lib/saas-catalog/offer-editing";
import type { SaasPackageCode } from "@backend/lib/saas-catalog/types";
import {
  PACKAGE_CODES,
  buildOfferPatch,
  describePatch,
  addonsOf,
  servicesOf,
  hasChanges,
  isBasicPaid,
  pricingOf,
  sourceModule,
  type WorkingState,
} from "./patch";

const PRODUCTS = [
  { key: "leadforge_flow", label: "LeadForge Flow" },
  { key: "erp_juridico", label: "Legispro" },
] as const;
type ProductKey = (typeof PRODUCTS)[number]["key"];

const fieldCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";

const toMasked = (cents: number | null) =>
  cents === null ? "" : formatCurrencyValue(cents / 100);
const toCents = (masked: string): number | null =>
  masked.trim() === "" ? null : Math.round(currencyToNumber(masked) * 100);

/** Motivo que o servidor deu para recusar (`{ error }`); genérico não ajuda. */
async function serverReason(res: Response): Promise<string | null> {
  try {
    const body = (await res.json()) as { error?: unknown };
    return typeof body.error === "string" && body.error !== "dados inválidos"
      ? body.error
      : null;
  } catch {
    return null;
  }
}

function initialWorking(draft: OfferDraftView): WorkingState {
  return structuredClone({
    packages: draft.packages,
    pricing: pricingOf(draft),
    basicPaid: isBasicPaid(draft),
    addons: addonsOf(draft),
    services: servicesOf(draft),
  });
}

/**
 * Aba Planos da Gestão SaaS (Feature-019.3). Edita valor, itens e cotas por
 * pacote e publica uma NOVA versão da oferta. A tela só envia a intenção; o
 * servidor revalida tudo. O valor é de teste (sem cobrança e invisível ao
 * cliente, decisão D6) e vale só para quem contratar a nova versão.
 */
export function SaasPlanosView() {
  const packageLabels = usePackageLabels();
  const [productKey, setProductKey] = useState<ProductKey>("leadforge_flow");
  const [draft, setDraft] = useState<OfferDraftView | null>(null);
  const [working, setWorking] = useState<WorkingState | null>(null);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<
    "ok" | "error" | "forbidden" | "no-version"
  >("ok");
  const [reload, setReload] = useState(0);
  const [reviewing, setReviewing] = useState(false);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [published, setPublished] = useState<number | null>(null);
  const [stage, setStage] = useState<"internal_test" | "approved">(
    "internal_test",
  );
  const [confirmCommercial, setConfirmCommercial] = useState(false);
  const [draftSaved, setDraftSaved] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [confirmInitial, setConfirmInitial] = useState(false);
  const [creatingInitial, setCreatingInitial] = useState(false);
  const [initialError, setInitialError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setStatus("ok");
    (async () => {
      try {
        const res = await fetch(
          `/api/painel/saas/ofertas/${productKey}/atual`,
          {
            signal: controller.signal,
          },
        );
        if (res.status === 401 || res.status === 403) {
          setStatus("forbidden");
          return;
        }
        if (res.status === 404) {
          setDraft(null);
          setWorking(null);
          setStatus("no-version");
          return;
        }
        if (!res.ok) throw new Error("api");
        const body = (await res.json()) as OfferDraftView;
        setDraft(body);
        setWorking(initialWorking(body));
        setStage(body.pricing?.stage ?? "internal_test");
      } catch (e) {
        if ((e as Error).name !== "AbortError") setStatus("error");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [productKey, reload]);

  const patch = useMemo(
    () => (draft && working ? buildOfferPatch(draft, working) : {}),
    [draft, working],
  );
  const originalStage = draft?.pricing?.stage ?? "internal_test";
  const stageChanged = stage !== originalStage;
  const changed = hasChanges(patch) || stageChanged;
  const lines = useMemo(
    () =>
      draft
        ? [
            ...(stageChanged
              ? [
                  "Preço passa de " +
                    (originalStage === "approved" ? "comercial" : "de teste") +
                    " para " +
                    (stage === "approved" ? "comercial" : "de teste"),
                ]
              : []),
            ...describePatch(draft, patch, packageLabels),
          ]
        : [],
    [draft, patch, stageChanged, originalStage, stage, packageLabels],
  );
  const commercial = stage === "approved";
  const baseApproved = originalStage === "approved";

  const allModules = useMemo(() => {
    if (!draft) return [];
    const keys = new Set<string>();
    for (const code of PACKAGE_CODES) {
      for (const m of draft.packages[code]) keys.add(m.moduleKey);
    }
    // Feature-043: módulos do catálogo que nenhum plano tem ainda (ex.: SIJ).
    for (const m of draft.catalogModules) keys.add(m.moduleKey);
    return [...keys];
  }, [draft]);

  // Cotas que um extra pode somar: as métricas que a versão já tem e as que
  // só existem por extra no catálogo (Feature-042, ex.: OABs do DJEN).
  const metricOptions = useMemo(() => {
    const seen = new Set<string>();
    const out: { moduleKey: string; metric: string }[] = [];
    for (const m of draft?.catalogMetrics ?? []) {
      seen.add(`${m.moduleKey}|${m.metric}`);
      out.push({ ...m });
    }
    for (const code of PACKAGE_CODES) {
      for (const m of draft?.packages[code] ?? []) {
        for (const metric of Object.keys(m.limits)) {
          const id = `${m.moduleKey}|${metric}`;
          if (!seen.has(id)) {
            seen.add(id);
            out.push({ moduleKey: m.moduleKey, metric });
          }
        }
      }
    }
    return out;
  }, [draft]);

  const toggleModule = useCallback(
    (pkg: SaasPackageCode, moduleKey: string, on: boolean) => {
      setWorking((w) => {
        if (!w || !draft) return w;
        const next = structuredClone(w);
        if (on) {
          // Religar um módulo que o pacote já tinha volta à definição original.
          const source =
            draft.packages[pkg].find((m) => m.moduleKey === moduleKey) ??
            sourceModule(draft.packages, pkg, moduleKey, draft.catalogModules);
          if (
            source &&
            !next.packages[pkg].some((m) => m.moduleKey === moduleKey)
          ) {
            next.packages[pkg].push(structuredClone(source));
          }
        } else {
          next.packages[pkg] = next.packages[pkg].filter(
            (m) => m.moduleKey !== moduleKey,
          );
        }
        return next;
      });
    },
    [draft],
  );

  const setLimit = (
    pkg: SaasPackageCode,
    moduleKey: string,
    metric: string,
    raw: string,
  ) => {
    const amount = raw === "" ? 0 : Math.max(0, Math.floor(Number(raw)));
    if (!Number.isFinite(amount)) return;
    setWorking((w) => {
      if (!w) return w;
      const next = structuredClone(w);
      const mod = next.packages[pkg].find((m) => m.moduleKey === moduleKey);
      if (mod) mod.limits[metric] = amount;
      return next;
    });
  };

  const setPrice = (
    pkg: SaasPackageCode,
    field: "monthlyCents" | "yearlyCents",
    masked: string,
  ) => {
    setWorking((w) =>
      w
        ? {
            ...w,
            pricing: {
              ...w.pricing,
              [pkg]: { ...w.pricing[pkg], [field]: toCents(masked) },
            },
          }
        : w,
    );
  };

  async function createInitial() {
    setCreatingInitial(true);
    setInitialError(null);
    try {
      const res = await fetch(
        `/api/painel/saas/ofertas/${productKey}/inicial`,
        {
          method: "POST",
        },
      );
      if (res.ok) {
        setConfirmInitial(false);
        setReload((n) => n + 1);
        return;
      }
      setInitialError("Não foi possível criar a versão inicial agora.");
    } catch {
      setInitialError("Não foi possível criar a versão inicial agora.");
    } finally {
      setCreatingInitial(false);
    }
  }

  async function publish() {
    if (!draft) return;
    setSaving(true);
    setSaveError(null);
    try {
      const res = await fetch(
        `/api/painel/saas/ofertas/${productKey}/versoes`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            baseVersionId: draft.baseVersionId,
            reason: reason.trim(),
            stage,
            ...(commercial ? { confirmCommercial } : {}),
            ...patch,
          }),
        },
      );
      if (res.ok) {
        const body = (await res.json()) as { versionNumber: number };
        setPublished(body.versionNumber);
        setReviewing(false);
        setReason("");
        setConfirmCommercial(false);
        setReload((n) => n + 1);
        setRefreshKey((n) => n + 1);
        return;
      }
      if (res.status === 409) {
        setSaveError(
          "Outra versão foi publicada enquanto você editava. Recarregue a oferta e refaça a alteração.",
        );
      } else if (res.status === 400) {
        const refusal = await serverReason(res);
        setSaveError(
          refusal
            ? `O servidor recusou a alteração: ${refusal}.`
            : "O servidor recusou a alteração (valor, item ou cota inválidos).",
        );
      } else {
        setSaveError("Não foi possível publicar agora. Tente de novo.");
      }
    } catch {
      setSaveError("Não foi possível publicar agora. Tente de novo.");
    } finally {
      setSaving(false);
    }
  }

  async function saveDraft() {
    if (!draft) return;
    setSaving(true);
    setSaveError(null);
    try {
      const res = await fetch(
        "/api/painel/saas/ofertas/" + productKey + "/rascunho",
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            baseVersionId: draft.baseVersionId,
            reason: reason.trim(),
            stage,
            ...patch,
          }),
        },
      );
      if (res.ok) {
        setReviewing(false);
        setDraftSaved(true);
        setRefreshKey((n) => n + 1);
        return;
      }
      const refusal = res.status === 400 ? await serverReason(res) : null;
      setSaveError(
        res.status === 409
          ? "Outra versão foi publicada. Recarregue a oferta e refaça a alteração."
          : refusal
            ? `O servidor recusou o rascunho: ${refusal}.`
            : "O servidor recusou o rascunho (valores, itens ou etapa inválidos).",
      );
    } catch {
      setSaveError("Não foi possível salvar o rascunho agora.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <label
            htmlFor="planos-produto"
            className="mb-1 block text-xs font-medium text-navy-100/60"
          >
            Produto
          </label>
          <select
            id="planos-produto"
            className={fieldCls}
            value={productKey}
            onChange={(e) => {
              setPublished(null);
              setProductKey(e.target.value as ProductKey);
            }}
          >
            {PRODUCTS.map((p) => (
              <option key={p.key} value={p.key}>
                {p.label}
              </option>
            ))}
          </select>
        </div>
        {draft ? (
          <p className="text-xs text-navy-100/60">
            Versão atual {draft.baseVersionNumber}. Ao publicar, nasce a versão{" "}
            {draft.nextVersionNumber}.
          </p>
        ) : null}
      </div>

      <SaasCadastroCard
        key={productKey}
        refreshKey={refreshKey}
        productKey={productKey}
        productLabel={PRODUCTS.find((p) => p.key === productKey)?.label ?? ""}
      />

      <SaasTrialCard
        key={`trial-${productKey}`}
        productKey={productKey}
        productLabel={PRODUCTS.find((p) => p.key === productKey)?.label ?? ""}
      />

      {productKey === "erp_juridico" ? <SaasLandingVideosCard /> : null}

      <p className="max-w-3xl text-sm text-navy-100/70">
        Valor de teste não gera cobrança e o cliente não o vê. Preço comercial
        só vale depois de publicado e confirmado, e apenas para quem contratar a
        nova versão; quem já assina mantém a versão e o preço atuais.
      </p>

      <SaasOfertaRascunho
        productKey={productKey}
        productLabel={PRODUCTS.find((p) => p.key === productKey)?.label ?? ""}
        refreshKey={refreshKey}
        onPublished={(n) => {
          setPublished(n);
          setReload((r) => r + 1);
          // O card do cadastro relê e oferece liberar a versão nova.
          setRefreshKey((k) => k + 1);
        }}
      />

      {draftSaved ? (
        <p role="status" className="text-sm text-emerald-300">
          Rascunho salvo. Ele não muda ninguém até ser publicado.
        </p>
      ) : null}

      {published !== null ? (
        <p role="status" className="text-sm text-emerald-300">
          Versão {published} publicada. Quem já assina não foi alterado. Para os
          valores novos aparecerem na landing e no cadastro, use &quot;Liberar
          versão {published}&quot; no card do cadastro acima.
        </p>
      ) : null}

      {loading ? (
        <div aria-busy="true" aria-live="polite" className="space-y-3">
          <Skeleton className="h-40 w-full bg-white/10" />
          <span className="sr-only">Carregando planos</span>
        </div>
      ) : null}

      {!loading && status === "forbidden" ? (
        <p role="alert" className="text-sm text-orange-200">
          Sua sessão não tem acesso a esta tela.
        </p>
      ) : null}

      {!loading && status === "no-version" ? (
        <div role="status" className="space-y-3">
          <p className="text-sm text-navy-100/70">
            Este produto ainda não tem versão publicada. Crie a versão inicial
            (sem preço) para poder editar planos e valores.
          </p>
          {confirmInitial ? (
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-sm text-white">
                Criar a versão 1 de{" "}
                {PRODUCTS.find((p) => p.key === productKey)?.label}?
              </span>
              <Button
                type="button"
                disabled={creatingInitial}
                onClick={createInitial}
              >
                {creatingInitial ? "Criando…" : "Confirmar"}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={creatingInitial}
                onClick={() => setConfirmInitial(false)}
              >
                Cancelar
              </Button>
            </div>
          ) : (
            <Button type="button" onClick={() => setConfirmInitial(true)}>
              Criar versão inicial
            </Button>
          )}
          {initialError ? (
            <p role="alert" className="text-sm text-orange-200">
              {initialError}
            </p>
          ) : null}
        </div>
      ) : null}

      {!loading && status === "error" ? (
        <div role="alert" className="space-y-3">
          <p className="text-sm text-orange-200">
            Não foi possível carregar os planos.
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

      {!loading && status === "ok" && draft && working ? (
        <>
          <fieldset className="flex flex-wrap items-center gap-4">
            <legend className="mb-1 text-xs font-medium text-navy-100/60">
              Tipo do preço desta alteração
            </legend>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="planos-stage"
                checked={stage === "internal_test"}
                disabled={baseApproved}
                onChange={() => setStage("internal_test")}
                className="h-4 w-4 accent-orange-400"
              />
              Valor de teste
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="planos-stage"
                checked={stage === "approved"}
                onChange={() => setStage("approved")}
                className="h-4 w-4 accent-orange-400"
              />
              Preço comercial
            </label>
            {baseApproved ? (
              <span className="text-xs text-amber-200">
                A versão atual já é comercial: a próxima também precisa ser.
              </span>
            ) : null}
          </fieldset>

          <div className="grid gap-4 lg:grid-cols-3">
            {PACKAGE_CODES.map((pkg) => {
              const priced = pkg === "free" ? working.basicPaid : true;
              return (
                <Card key={pkg} className="border-white/10 bg-white/5">
                  <CardContent className="space-y-4 p-4">
                    <div className="flex items-center justify-between">
                      <SaasPlanoNome code={pkg} />
                    </div>

                    {pkg === "free" ? (
                      <label
                        htmlFor="basic-pago"
                        className="flex items-center gap-2 text-sm"
                      >
                        <input
                          id="basic-pago"
                          type="checkbox"
                          checked={working.basicPaid}
                          onChange={(e) =>
                            setWorking((w) =>
                              w ? { ...w, basicPaid: e.target.checked } : w,
                            )
                          }
                          className="h-4 w-4 accent-orange-400"
                        />
                        Cobrar por este plano
                      </label>
                    ) : null}

                    {priced ? (
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label
                            htmlFor={`${pkg}-mensal`}
                            className="mb-1 block text-xs text-navy-100/60"
                          >
                            Valor mensal
                          </label>
                          <CurrencyInput
                            id={`${pkg}-mensal`}
                            value={toMasked(working.pricing[pkg].monthlyCents)}
                            onChange={(v) => setPrice(pkg, "monthlyCents", v)}
                          />
                        </div>
                        <div>
                          <label
                            htmlFor={`${pkg}-anual`}
                            className="mb-1 block text-xs text-navy-100/60"
                          >
                            Valor anual
                          </label>
                          <CurrencyInput
                            id={`${pkg}-anual`}
                            value={toMasked(working.pricing[pkg].yearlyCents)}
                            onChange={(v) => setPrice(pkg, "yearlyCents", v)}
                          />
                        </div>
                      </div>
                    ) : null}

                    <fieldset className="space-y-3">
                      <legend className="mb-1 text-xs font-medium text-navy-100/60">
                        Itens do plano
                      </legend>
                      {allModules.map((moduleKey) => {
                        const mod = working.packages[pkg].find(
                          (m) => m.moduleKey === moduleKey,
                        );
                        const id = `${pkg}-${moduleKey}`;
                        return (
                          <div key={moduleKey} className="space-y-2">
                            <label
                              htmlFor={id}
                              className="flex items-center gap-2 text-sm"
                            >
                              <input
                                id={id}
                                type="checkbox"
                                checked={Boolean(mod)}
                                onChange={(e) =>
                                  toggleModule(pkg, moduleKey, e.target.checked)
                                }
                                className="h-4 w-4 accent-orange-400"
                              />
                              {moduleLabel(moduleKey)}
                            </label>
                            {mod ? (
                              <div className="grid grid-cols-2 gap-2 pl-6">
                                {Object.entries(mod.limits).map(
                                  ([metric, amount]) => (
                                    <div key={metric}>
                                      <label
                                        htmlFor={`${id}-${metric}`}
                                        className="mb-1 block text-xs text-navy-100/60"
                                      >
                                        {metricLabel(metric)}
                                      </label>
                                      <input
                                        id={`${id}-${metric}`}
                                        type="number"
                                        min={0}
                                        step={1}
                                        inputMode="numeric"
                                        className={fieldCls}
                                        value={amount}
                                        onChange={(e) =>
                                          setLimit(
                                            pkg,
                                            moduleKey,
                                            metric,
                                            e.target.value,
                                          )
                                        }
                                      />
                                    </div>
                                  ),
                                )}
                              </div>
                            ) : null}
                          </div>
                        );
                      })}
                    </fieldset>
                  </CardContent>
                </Card>
              );
            })}
          </div>

          <SaasExtrasSection
            addons={working.addons}
            metrics={metricOptions}
            modules={allModules}
            basicPaid={working.basicPaid}
            onChange={(addons) => setWorking((w) => (w ? { ...w, addons } : w))}
          />

          <SaasServicosSection
            services={working.services}
            onChange={(services) =>
              setWorking((w) => (w ? { ...w, services } : w))
            }
          />

          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              disabled={!changed}
              onClick={() => {
                setSaveError(null);
                setPublished(null);
                setDraftSaved(false);
                setConfirmCommercial(false);
                setReviewing(true);
              }}
            >
              Revisar alterações
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={!changed}
              onClick={() => setWorking(initialWorking(draft))}
            >
              Descartar
            </Button>
            {!changed ? (
              <span className="text-xs text-navy-100/60">
                Nenhuma alteração ainda.
              </span>
            ) : null}
          </div>
        </>
      ) : null}

      {reviewing && draft ? (
        <Modal
          title="Publicar nova versão da oferta"
          onClose={() => (saving ? undefined : setReviewing(false))}
          footer={
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={saving}
                onClick={() => setReviewing(false)}
                autoFocus
              >
                Cancelar
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={saving || reason.trim().length < 10}
                onClick={saveDraft}
              >
                Salvar como rascunho
              </Button>
              <Button
                type="button"
                disabled={
                  saving ||
                  reason.trim().length < 10 ||
                  (commercial && !confirmCommercial)
                }
                onClick={publish}
              >
                {saving
                  ? "Publicando…"
                  : `Publicar versão ${draft.nextVersionNumber}`}
              </Button>
            </div>
          }
        >
          <div className="space-y-3 text-sm">
            <p>
              Vai criar a versão {draft.nextVersionNumber} de{" "}
              {PRODUCTS.find((p) => p.key === productKey)?.label}. Vale a partir
              de agora para novos contratos; quem já assina mantém a versão
              atual.
            </p>
            <ul className="list-disc space-y-1 pl-5">
              {lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            {commercial ? (
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  className="mt-1 h-4 w-4 accent-orange-400"
                  checked={confirmCommercial}
                  onChange={(e) => setConfirmCommercial(e.target.checked)}
                />
                <span>
                  Confirmo que estes são preços comerciais e que valem só para
                  quem contratar a nova versão (necessário para publicar).
                </span>
              </label>
            ) : null}
            <div>
              <label
                htmlFor="planos-motivo"
                className="mb-1 block text-xs font-medium text-navy-100/60"
              >
                Motivo (mínimo 10 caracteres)
              </label>
              <textarea
                id="planos-motivo"
                className={fieldCls}
                rows={3}
                maxLength={300}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                aria-invalid={reason.length > 0 && reason.trim().length < 10}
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
    </div>
  );
}
