"use client";

import { useCallback, useEffect, useState } from "react";

import { Badge } from "@frontend/components/ui/Badge";
import { Button } from "@frontend/components/ui/Button";
import { Card, CardContent } from "@frontend/components/ui/Card";

interface Config {
  settings: { fxCentsPerUsd: number; marginPct: number } | null;
  routerKeyConfigured: boolean;
  enabled: boolean;
}

interface RouterModel {
  modelId: string;
  name: string;
  contextLength: number | null;
  inputCentsPerMTok: number | null;
  outputCentsPerMTok: number | null;
  inCatalog: boolean;
}

/** Evento que a lista de modelos escuta para recarregar. */
export const AI_MODELS_CHANGED = "saas-ia-modelos-alterados";

const fieldCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";

const brl = (cents: number | null) =>
  cents === null
    ? "—"
    : (cents / 100).toLocaleString("pt-BR", {
        style: "currency",
        currency: "BRL",
      });

async function send(url: string, method: string, body?: unknown) {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: res.ok, data };
}

/**
 * Roteador de modelos (Feature-027.4): câmbio e margem, busca no roteador e
 * "Atualizar preços". O preço em reais é calculado no servidor a partir do
 * preço do roteador; a tela só mostra.
 */
export function SaasIaRoteador() {
  const [config, setConfig] = useState<Config | null>(null);
  const [fx, setFx] = useState("");
  const [margin, setMargin] = useState("");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<RouterModel[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/saas/admin/ia/configuracao", {
        cache: "no-store",
      });
      if (!res.ok) return;
      const body = (await res.json()) as Config;
      setConfig(body);
      if (body.settings) {
        setFx(String(body.settings.fxCentsPerUsd / 100).replace(".", ","));
        setMargin(String(body.settings.marginPct));
      }
    } catch {
      // sem configuração, os botões seguem desabilitados
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function run(action: () => Promise<string | null>) {
    setBusy(true);
    setMessage(null);
    try {
      setMessage(await action());
    } catch {
      setMessage("Não foi possível concluir agora.");
    } finally {
      setBusy(false);
    }
  }

  const saveSettings = () =>
    run(async () => {
      const { ok, data } = await send(
        "/api/saas/admin/ia/configuracao",
        "PUT",
        {
          fxCentsPerUsd: Math.round(Number(fx.replace(",", ".")) * 100),
          marginPct: Math.round(Number(margin)),
        },
      );
      if (!ok) return String(data.error ?? "Revise câmbio e margem.");
      await load();
      return "Câmbio e margem salvos. Use “Atualizar preços” para aplicar ao catálogo.";
    });

  const search = () =>
    run(async () => {
      const res = await fetch(
        `/api/saas/admin/ia/roteador?q=${encodeURIComponent(query)}`,
        { cache: "no-store" },
      );
      const data = (await res.json().catch(() => ({}))) as {
        models?: RouterModel[];
        error?: string;
      };
      if (!res.ok) return data.error ?? "Não foi possível buscar no roteador.";
      setResults(data.models ?? []);
      return null;
    });

  const add = (model: RouterModel) =>
    run(async () => {
      const { ok, data } = await send("/api/saas/admin/ia/roteador", "POST", {
        modelId: model.modelId,
        label: model.name.slice(0, 60),
        packages: ["plus", "premium"],
        active: false,
      });
      if (!ok) return String(data.error ?? "Não foi possível adicionar.");
      window.dispatchEvent(new Event(AI_MODELS_CHANGED));
      setResults((list) =>
        list
          ? list.map((m) =>
              m.modelId === model.modelId ? { ...m, inCatalog: true } : m,
            )
          : list,
      );
      return `${model.name} entrou no catálogo, inativo. Revise planos e ative na lista.`;
    });

  const sync = () =>
    run(async () => {
      const { ok, data } = await send(
        "/api/saas/admin/ia/roteador/sincronizar",
        "POST",
      );
      if (!ok) return String(data.error ?? "Não foi possível atualizar.");
      window.dispatchEvent(new Event(AI_MODELS_CHANGED));
      const off = (data.deactivated as string[] | undefined) ?? [];
      return `${String(data.updated ?? 0)} preço(s) atualizado(s).${
        off.length
          ? ` Desativados (saíram do roteador): ${off.join(", ")}.`
          : ""
      }`;
    });

  const ready = Boolean(config?.routerKeyConfigured && config.settings);

  return (
    <section aria-labelledby="ia-roteador" className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="ia-roteador" className="text-base font-semibold">
          Roteador de modelos
        </h2>
        <Badge variant={config?.routerKeyConfigured ? "success" : "default"}>
          {config?.routerKeyConfigured
            ? "Chave configurada"
            : "Sem OPENROUTER_API_KEY"}
        </Badge>
        <Badge variant={config?.enabled ? "success" : "default"}>
          {config?.enabled ? "IA ligada" : "IA desligada (SAAS_AI_ENABLED)"}
        </Badge>
      </div>
      <p className="text-sm text-navy-100/70">
        Uma chave só dá acesso aos modelos do roteador. O preço em reais = preço
        do roteador × câmbio × (1 + margem), arredondado para cima, e fica
        congelado até você clicar em “Atualizar preços”. Toda chamada exige
        provedor sem coleta de dados e com retenção zero.
      </p>

      <Card className="border-white/10 bg-white/5">
        <CardContent className="grid gap-2 p-4 sm:grid-cols-[1fr_1fr_auto_auto]">
          <label className="text-xs text-navy-100/60">
            Câmbio (R$ por US$)
            <input
              className={fieldCls}
              inputMode="decimal"
              value={fx}
              onChange={(e) => setFx(e.target.value)}
            />
          </label>
          <label className="text-xs text-navy-100/60">
            Margem (%)
            <input
              className={fieldCls}
              inputMode="numeric"
              value={margin}
              onChange={(e) => setMargin(e.target.value)}
            />
          </label>
          <Button
            type="button"
            className="self-end"
            disabled={busy || !fx || margin === ""}
            onClick={() => void saveSettings()}
          >
            Salvar
          </Button>
          <Button
            type="button"
            variant="outline"
            className="self-end"
            disabled={busy || !ready}
            onClick={() => void sync()}
          >
            Atualizar preços
          </Button>
        </CardContent>
      </Card>

      <div className="flex gap-2">
        <input
          aria-label="Buscar modelo no roteador"
          className={fieldCls}
          placeholder="Buscar (ex.: claude, gpt, gemini)"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <Button
          type="button"
          disabled={busy || !config?.routerKeyConfigured}
          onClick={() => void search()}
        >
          Buscar
        </Button>
      </div>

      {message ? (
        <p role="status" className="text-sm">
          {message}
        </p>
      ) : null}

      {results ? (
        results.length === 0 ? (
          <p className="text-sm text-navy-100/60">Nenhum modelo encontrado.</p>
        ) : (
          <ul className="space-y-2">
            {results.map((m) => (
              <li
                key={m.modelId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 p-3 text-sm"
              >
                <div>
                  <p className="font-medium">{m.name}</p>
                  <p className="text-xs text-navy-100/60">
                    {m.modelId} · entrada {brl(m.inputCentsPerMTok)} · saída{" "}
                    {brl(m.outputCentsPerMTok)} por milhão
                  </p>
                </div>
                {m.inCatalog ? (
                  <Badge>No catálogo</Badge>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy || !config?.settings}
                    onClick={() => void add(m)}
                  >
                    Adicionar
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )
      ) : null}
    </section>
  );
}
