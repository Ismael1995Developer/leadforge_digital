"use client";

import { useCallback, useEffect, useState } from "react";

import { Badge } from "@frontend/components/ui/Badge";
import { Button } from "@frontend/components/ui/Button";
import { Card, CardContent } from "@frontend/components/ui/Card";
import { usePackageLabels } from "@frontend/components/panel/saas/usePackageLabels";

type Provider = "openrouter" | "anthropic" | "openai" | "google";
type Pkg = "free" | "plus" | "premium";

interface ModelView {
  id: string;
  provider: Provider;
  modelId: string;
  label: string;
  inputCentsPerMTok: number;
  outputCentsPerMTok: number;
  packages: Pkg[];
  active: boolean;
  providerKeyConfigured: boolean;
  sourceUsdPerMTok?: { input: number; output: number } | null;
}

const PROVIDER_LABEL: Record<Provider, string> = {
  openrouter: "Roteador (OpenRouter)",
  anthropic: "Anthropic",
  openai: "OpenAI",
  google: "Google",
};
const PROVIDER_ENV: Record<Provider, string> = {
  openrouter: "OPENROUTER_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  google: "GEMINI_API_KEY",
};

const fieldCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";

const brl = (cents: number) =>
  (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

const EMPTY = {
  provider: "openrouter" as Provider,
  modelId: "",
  label: "",
  input: "",
  output: "",
  packages: ["plus", "premium"] as Pkg[],
  active: false,
};

/**
 * Catálogo de modelos de IA da plataforma (Feature-027.1). O Master define
 * quais modelos os clientes poderão escolher e o preço por milhão de tokens.
 * A chave de cada provedor fica no ambiente do servidor — aqui só aparece se
 * ela existe. Nenhum modelo é usado pelo cliente ainda (027.4).
 */
export function SaasIaModelos() {
  const labels = usePackageLabels();
  const [models, setModels] = useState<ModelView[] | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/saas/admin/ia/modelos", {
        cache: "no-store",
      });
      const body = (await res.json()) as { models?: ModelView[] };
      setModels(res.ok ? (body.models ?? []) : []);
    } catch {
      setModels([]);
    }
  }, []);

  useEffect(() => {
    void load();
    // O roteador (SaasIaRoteador) avisa quando adiciona modelo ou atualiza preço.
    const reload = () => void load();
    window.addEventListener("saas-ia-modelos-alterados", reload);
    return () =>
      window.removeEventListener("saas-ia-modelos-alterados", reload);
  }, [load]);

  const toCents = (v: string) => Math.round(Number(v.replace(",", ".")) * 100);

  async function save(model?: ModelView) {
    setSaving(true);
    setMessage(null);
    const body = model
      ? {
          provider: model.provider,
          modelId: model.modelId,
          label: model.label,
          inputCentsPerMTok: model.inputCentsPerMTok,
          outputCentsPerMTok: model.outputCentsPerMTok,
          packages: model.packages,
          active: !model.active,
        }
      : {
          provider: form.provider,
          modelId: form.modelId.trim(),
          label: form.label.trim(),
          inputCentsPerMTok: toCents(form.input),
          outputCentsPerMTok: toCents(form.output),
          packages: form.packages,
          active: form.active,
        };
    try {
      const res = await fetch("/api/saas/admin/ia/modelos", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        setMessage(err.error ?? "Não foi possível salvar o modelo.");
        return;
      }
      if (!model) setForm(EMPTY);
      await load();
    } catch {
      setMessage("Não foi possível salvar o modelo.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-labelledby="ia-modelos" className="space-y-4">
      <div>
        <h2 id="ia-modelos" className="text-base font-semibold">
          Modelos de IA
        </h2>
        <p className="text-sm text-navy-100/70">
          Os clientes só escolhem entre os modelos ativos aqui e pagam pelo uso
          com o saldo de IA. Preço por milhão de tokens. A chave de cada
          provedor fica no servidor, nunca nesta tela.
        </p>
      </div>

      {models === null ? (
        <p className="text-sm text-navy-100/60">Carregando…</p>
      ) : models.length === 0 ? (
        <p className="text-sm text-navy-100/60">Nenhum modelo cadastrado.</p>
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {models.map((m) => (
            <li key={m.id}>
              <Card className="border-white/10 bg-white/5">
                <CardContent className="space-y-2 p-4 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-semibold">{m.label}</h3>
                    <Badge variant={m.active ? "success" : "default"}>
                      {m.active ? "Ativo" : "Inativo"}
                    </Badge>
                  </div>
                  <p className="text-navy-100/70">
                    {PROVIDER_LABEL[m.provider]} · {m.modelId}
                  </p>
                  <p>
                    Entrada {brl(m.inputCentsPerMTok)} · Saída{" "}
                    {brl(m.outputCentsPerMTok)} por milhão de tokens
                  </p>
                  {m.sourceUsdPerMTok ? (
                    <p className="text-xs text-navy-100/60">
                      Roteador: US$ {m.sourceUsdPerMTok.input} / US${" "}
                      {m.sourceUsdPerMTok.output} por milhão
                    </p>
                  ) : null}
                  <p className="text-navy-100/70">
                    Planos: {m.packages.map((p) => labels[p]).join(", ") || "—"}
                  </p>
                  {m.providerKeyConfigured ? null : (
                    <p className="text-amber-200">
                      Chave do provedor ausente: defina{" "}
                      {PROVIDER_ENV[m.provider]} no servidor.
                    </p>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={saving}
                    onClick={() => void save(m)}
                  >
                    {m.active ? "Desativar" : "Ativar"}
                  </Button>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}

      <Card className="border-white/10 bg-white/5">
        <CardContent className="space-y-3 p-4">
          <h3 className="text-sm font-semibold">
            Adicionar ou atualizar modelo
          </h3>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="text-xs text-navy-100/60">
              Provedor
              <select
                className={fieldCls}
                value={form.provider}
                onChange={(e) =>
                  setForm({ ...form, provider: e.target.value as Provider })
                }
              >
                {(Object.keys(PROVIDER_LABEL) as Provider[]).map((p) => (
                  <option key={p} value={p}>
                    {PROVIDER_LABEL[p]}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs text-navy-100/60">
              Id do modelo no provedor
              <input
                className={fieldCls}
                value={form.modelId}
                maxLength={100}
                onChange={(e) => setForm({ ...form, modelId: e.target.value })}
              />
            </label>
            <label className="text-xs text-navy-100/60">
              Nome para o cliente
              <input
                className={fieldCls}
                value={form.label}
                maxLength={60}
                onChange={(e) => setForm({ ...form, label: e.target.value })}
              />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs text-navy-100/60">
                Entrada (R$/milhão)
                <input
                  className={fieldCls}
                  inputMode="decimal"
                  value={form.input}
                  onChange={(e) => setForm({ ...form, input: e.target.value })}
                />
              </label>
              <label className="text-xs text-navy-100/60">
                Saída (R$/milhão)
                <input
                  className={fieldCls}
                  inputMode="decimal"
                  value={form.output}
                  onChange={(e) => setForm({ ...form, output: e.target.value })}
                />
              </label>
            </div>
          </div>
          <fieldset className="flex flex-wrap gap-4 text-sm">
            <legend className="mb-1 text-xs text-navy-100/60">Planos</legend>
            {(["free", "plus", "premium"] as Pkg[]).map((p) => (
              <label key={p} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-orange-400"
                  checked={form.packages.includes(p)}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      packages: e.target.checked
                        ? [...form.packages, p]
                        : form.packages.filter((x) => x !== p),
                    })
                  }
                />
                {labels[p]}
              </label>
            ))}
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                className="h-4 w-4 accent-orange-400"
                checked={form.active}
                onChange={(e) => setForm({ ...form, active: e.target.checked })}
              />
              Ativo
            </label>
          </fieldset>
          {message ? (
            <p role="alert" className="text-xs text-red-300">
              {message}
            </p>
          ) : null}
          <Button
            type="button"
            disabled={
              saving ||
              form.modelId.trim().length < 2 ||
              form.label.trim().length < 2 ||
              form.input === "" ||
              form.output === ""
            }
            onClick={() => void save()}
          >
            {saving ? "Salvando…" : "Salvar modelo"}
          </Button>
        </CardContent>
      </Card>
    </section>
  );
}
