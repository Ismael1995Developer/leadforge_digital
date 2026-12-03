"use client";

import { useState } from "react";

import { Button } from "@frontend/components/ui/Button";
import { Card, CardContent } from "@frontend/components/ui/Card";
import { CurrencyInput } from "@frontend/components/panel/shared/CurrencyField";
import { currencyToNumber, formatCurrencyValue } from "@backend/lib/currency";
import {
  addonLabelMetricConflict,
  metricLabel,
  moduleLabel,
} from "@backend/lib/saas-catalog/labels";
import { usePackageLabels } from "@frontend/components/panel/saas/usePackageLabels";
import type { AddonDraft, DraftAddons } from "./patch";

const fieldCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";

const toMasked = (cents: number | null) =>
  cents === null ? "" : formatCurrencyValue(cents / 100);
const toCents = (masked: string): number | null =>
  masked.trim() === "" ? null : Math.round(currencyToNumber(masked) * 100);

/** "Usuário extra" → "usuario_extra" (chave estável, aceita pelo servidor). */
export function slugKey(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 59);
}

/** Valor do seletor para "libera o módulo" (Feature-043). */
const GRANT_PREFIX = "grant|";

export interface MetricOption {
  moduleKey: string;
  metric: string;
}

/**
 * Recursos extras da oferta (Feature-029.2). O Master cria, edita o valor e a
 * cota e remove; nada é publicado aqui: as mudanças entram no mesmo "Revisar
 * alterações" da aba e geram uma versão nova, sem afetar quem já contratou.
 */
export function SaasExtrasSection({
  addons,
  metrics,
  modules = [],
  basicPaid = false,
  onChange,
}: {
  addons: DraftAddons;
  metrics: MetricOption[];
  /**
   * Feature-043: módulos que um extra pode liberar inteiro (`stack: grant`),
   * ex.: o SIJ para o Basic. Vazio = só extras de cota, como antes.
   */
  modules?: string[];
  /** Basic com preço (028.2): só então o Basic aceita extra. */
  basicPaid?: boolean;
  onChange: (next: DraftAddons) => void;
}) {
  const packageCodes = basicPaid
    ? (["free", "plus", "premium"] as const)
    : (["plus", "premium"] as const);
  const labels = usePackageLabels();
  const [name, setName] = useState("");
  // Feature-033.B4: a métrica do extra novo é escolha explícita. Antes o 1º item
  // da lista (`users`) entrava calado e "Processos extra" saía como "+50 Usuários".
  // Com uma única opção não há ambiguidade e ela já vem marcada.
  const [newMetric, setNewMetric] = useState(
    metrics.length === 1 && modules.length === 0
      ? `${metrics[0]!.moduleKey}|${metrics[0]!.metric}`
      : "",
  );
  const [error, setError] = useState<string | null>(null);

  const patchAddon = (key: string, change: Partial<AddonDraft>) =>
    onChange({ ...addons, [key]: { ...addons[key]!, ...change } });

  function add() {
    const key = slugKey(name);
    if (key.length < 2) {
      setError("Dê um nome com pelo menos 2 letras ou números.");
      return;
    }
    if (addons[key]) {
      setError("Já existe um recurso extra com esse nome.");
      return;
    }
    if (metrics.length === 0 && modules.length === 0) {
      setError("Esta versão não tem cota para somar.");
      return;
    }
    // "grant|<módulo>" libera o módulo; "<módulo>|<métrica>" soma cota.
    const grant = newMetric.startsWith(GRANT_PREFIX)
      ? newMetric.slice(GRANT_PREFIX.length)
      : null;
    const first = grant
      ? null
      : metrics.find((m) => `${m.moduleKey}|${m.metric}` === newMetric);
    if (!first && !(grant && modules.includes(grant))) {
      setError("Escolha o que este recurso extra soma (usuários, processos…).");
      return;
    }
    setError(null);
    setName("");
    setNewMetric(metrics.length === 1 && modules.length === 0 ? newMetric : "");
    onChange({
      ...addons,
      [key]: first
        ? {
            stack: "add",
            label: name.trim(),
            moduleKey: first.moduleKey,
            metric: first.metric,
            amount: 1,
            packages: ["plus", "premium"],
            monthlyCents: null,
            yearlyCents: null,
          }
        : {
            stack: "grant",
            label: name.trim(),
            moduleKey: grant!,
            // Módulo avulso costuma ser para quem não o tem no plano.
            packages: basicPaid ? ["free"] : ["plus", "premium"],
            monthlyCents: null,
            yearlyCents: null,
          },
    });
  }

  const keys = Object.keys(addons);

  return (
    <section aria-labelledby="extras-titulo" className="space-y-3">
      <div>
        <h2 id="extras-titulo" className="text-base font-semibold">
          Recursos extras
        </h2>
        <p className="text-sm text-navy-100/70">
          Itens que o cliente contrata além do plano (usuário, processos,
          armazenamento). O valor é seu: muda só para quem contratar a próxima
          versão.
        </p>
      </div>

      {keys.length === 0 ? (
        <p className="text-sm text-navy-100/60">
          Nenhum recurso extra nesta versão.
        </p>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        {keys.map((key) => {
          const addon = addons[key]!;
          const value = `${addon.moduleKey}|${addon.metric ?? ""}`;
          return (
            <Card key={key} className="border-white/10 bg-white/5">
              <CardContent className="space-y-3 p-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="truncate text-sm font-semibold">
                    {addon.label ?? key}
                  </h3>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label={`Remover o recurso extra ${key}`}
                    onClick={() => {
                      const next = { ...addons };
                      delete next[key];
                      onChange(next);
                    }}
                  >
                    Remover
                  </Button>
                </div>

                {addon.stack === "add" ? (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label
                        htmlFor={`${key}-metric`}
                        className="mb-1 block text-xs text-navy-100/60"
                      >
                        O que soma
                      </label>
                      <select
                        id={`${key}-metric`}
                        className={fieldCls}
                        value={value}
                        onChange={(e) => {
                          const [moduleKey, metric] = e.target.value.split("|");
                          patchAddon(key, { moduleKey, metric });
                        }}
                      >
                        {metrics.map((m) => (
                          <option
                            key={`${m.moduleKey}|${m.metric}`}
                            value={`${m.moduleKey}|${m.metric}`}
                          >
                            {moduleLabel(m.moduleKey)} · {metricLabel(m.metric)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label
                        htmlFor={`${key}-amount`}
                        className="mb-1 block text-xs text-navy-100/60"
                      >
                        Quantidade por unidade
                      </label>
                      <input
                        id={`${key}-amount`}
                        type="number"
                        min={1}
                        step={1}
                        inputMode="numeric"
                        className={fieldCls}
                        value={addon.amount ?? 1}
                        onChange={(e) =>
                          patchAddon(key, {
                            amount: Math.max(1, Math.floor(+e.target.value)),
                          })
                        }
                      />
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-navy-100/60">
                    Libera o módulo {moduleLabel(addon.moduleKey)}.
                  </p>
                )}

                {addon.stack === "add" ? (
                  <div className="max-w-[12rem]">
                    <label
                      htmlFor={`${key}-max`}
                      className="mb-1 block text-xs text-navy-100/60"
                    >
                      Máximo por cliente
                    </label>
                    <input
                      id={`${key}-max`}
                      type="number"
                      min={1}
                      max={10}
                      step={1}
                      inputMode="numeric"
                      className={fieldCls}
                      value={addon.maxUnits ?? 1}
                      onChange={(e) => {
                        const n = Math.round(Number(e.target.value));
                        patchAddon(key, {
                          maxUnits: Number.isFinite(n)
                            ? Math.min(10, Math.max(1, n))
                            : 1,
                        });
                      }}
                    />
                    <p className="mt-1 text-xs text-navy-100/60">
                      Quantas vezes o mesmo cliente pode contratar (ex.: OAB
                      adicional = 4, para chegar a 5 com a inclusa).
                    </p>
                  </div>
                ) : null}

                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="mt-0.5 h-4 w-4 accent-orange-400"
                    checked={addon.immediate === true}
                    onChange={(e) =>
                      patchAddon(key, { immediate: e.target.checked })
                    }
                  />
                  <span>
                    Cobrar proporcional e liberar na hora
                    <span className="block text-xs text-navy-100/60">
                      Contratado no meio do mês, o cliente paga agora só a parte
                      que falta (Pix ou cartão) e o extra vale na hora; o valor
                      cheio entra nas mensalidades seguintes. Desligado, o extra
                      começa na próxima renovação.
                    </span>
                  </span>
                </label>

                <fieldset className="flex flex-wrap gap-4 text-sm">
                  <legend className="mb-1 text-xs text-navy-100/60">
                    Planos que aceitam
                  </legend>
                  {packageCodes.map((code) => (
                    <label key={code} className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-orange-400"
                        checked={addon.packages.includes(code)}
                        onChange={(e) =>
                          patchAddon(key, {
                            packages: e.target.checked
                              ? [...addon.packages, code]
                              : addon.packages.filter((c) => c !== code),
                          })
                        }
                      />
                      {labels[code]}
                    </label>
                  ))}
                </fieldset>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label
                      htmlFor={`${key}-mensal`}
                      className="mb-1 block text-xs text-navy-100/60"
                    >
                      Valor mensal
                    </label>
                    <CurrencyInput
                      id={`${key}-mensal`}
                      value={toMasked(addon.monthlyCents)}
                      onChange={(v) =>
                        patchAddon(key, { monthlyCents: toCents(v) })
                      }
                    />
                  </div>
                  <div>
                    <label
                      htmlFor={`${key}-anual`}
                      className="mb-1 block text-xs text-navy-100/60"
                    >
                      Valor anual
                    </label>
                    <CurrencyInput
                      id={`${key}-anual`}
                      value={toMasked(addon.yearlyCents)}
                      onChange={(v) =>
                        patchAddon(key, { yearlyCents: toCents(v) })
                      }
                    />
                  </div>
                </div>
                {addon.stack === "add" &&
                addonLabelMetricConflict(
                  addon.label ?? key.replaceAll("_", " "),
                  addon.metric,
                ) ? (
                  <p role="alert" className="text-xs text-red-300">
                    O nome não combina com o que este extra soma (
                    {metricLabel(addon.metric ?? "")}). Corrija antes de
                    publicar.
                  </p>
                ) : null}
                {addon.monthlyCents === null ? (
                  <p className="text-xs text-amber-200">
                    Sem valor mensal o recurso não é publicado.
                  </p>
                ) : null}
                {!basicPaid && addon.packages.includes("free") ? (
                  <p role="alert" className="text-xs text-red-300">
                    O {labels.free} só aceita extra quando tem preço. Ligue o
                    preço do {labels.free} ou desmarque-o aqui.
                  </p>
                ) : null}
                {addon.packages.length === 0 ? (
                  <p role="alert" className="text-xs text-red-300">
                    Escolha ao menos um plano.
                  </p>
                ) : null}
              </CardContent>
            </Card>
          );
        })}
      </div>

      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-[14rem] flex-1">
          <label
            htmlFor="extra-nome"
            className="mb-1 block text-xs text-navy-100/60"
          >
            Novo recurso extra
          </label>
          <input
            id="extra-nome"
            className={fieldCls}
            value={name}
            maxLength={40}
            placeholder="Ex.: Usuário extra"
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className="min-w-[12rem]">
          <label
            htmlFor="extra-metrica"
            className="mb-1 block text-xs text-navy-100/60"
          >
            O que soma
          </label>
          <select
            id="extra-metrica"
            className={fieldCls}
            value={newMetric}
            onChange={(e) => setNewMetric(e.target.value)}
          >
            <option value="">Escolha…</option>
            {metrics.map((m) => (
              <option
                key={`${m.moduleKey}|${m.metric}`}
                value={`${m.moduleKey}|${m.metric}`}
              >
                {moduleLabel(m.moduleKey)} · {metricLabel(m.metric)}
              </option>
            ))}
            {modules.map((moduleKey) => (
              <option key={moduleKey} value={`${GRANT_PREFIX}${moduleKey}`}>
                Libera o módulo {moduleLabel(moduleKey)}
              </option>
            ))}
          </select>
        </div>
        <Button type="button" variant="outline" onClick={add}>
          Adicionar
        </Button>
      </div>
      {error ? (
        <p role="alert" className="text-xs text-red-300">
          {error}
        </p>
      ) : null}
    </section>
  );
}
