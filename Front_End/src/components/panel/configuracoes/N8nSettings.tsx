"use client";

import { useEffect, useState } from "react";
import {
  Check,
  CircleAlert,
  Eye,
  EyeOff,
  Loader2,
  ShieldCheck,
  Wifi,
} from "lucide-react";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-cyan-400/60 focus:outline-none focus:ring-1 focus:ring-cyan-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

interface ConnectionInfo {
  configured: boolean;
  baseUrl: string;
  hasApiKey: boolean;
  source: "settings" | "environment" | null;
  configurationError?: string;
}

interface Health extends ConnectionInfo {
  connected: boolean;
  httpStatus?: number;
  error?: string;
}

/** Configuração e diagnóstico seguro da API do n8n. Apenas administradores. */
export function N8nSettings() {
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [connection, setConnection] = useState<ConnectionInfo | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [loading, setLoading] = useState(true);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const load = async () => {
    const res = await fetch("/api/painel/configuracoes/n8n");
    if (!res.ok)
      throw new Error("Não foi possível carregar a integração do n8n.");
    const json = await res.json();
    const next = json.connection as ConnectionInfo;
    setConnection(next);
    setBaseUrl(next.baseUrl ?? "");
  };

  useEffect(() => {
    load()
      .catch((reason: unknown) =>
        setError(
          reason instanceof Error
            ? reason.message
            : "Não foi possível carregar a integração do n8n.",
        ),
      )
      .finally(() => setLoading(false));
  }, []);

  const test = async () => {
    setTesting(true);
    setError(null);
    setSaved(false);
    try {
      const res = await fetch("/api/painel/configuracoes/n8n/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          baseUrl,
          ...(apiKey.trim() ? { apiKey } : {}),
        }),
      });
      const json = await res.json();
      if (!res.ok)
        throw new Error(json.error || "Não foi possível testar a conexão.");
      setHealth(json.health);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Não foi possível testar a conexão.",
      );
    } finally {
      setTesting(false);
    }
  };

  const save = async () => {
    if (!apiKey.trim()) {
      setError("Informe a API key para salvar a conexão do n8n.");
      return;
    }
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const res = await fetch("/api/painel/configuracoes/n8n", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ baseUrl, apiKey }),
      });
      const json = await res.json();
      if (!res.ok)
        throw new Error(json.error || "Não foi possível salvar a conexão.");
      setConnection(json.connection);
      setApiKey("");
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Não foi possível salvar a conexão.",
      );
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <p className="text-sm text-navy-100/40">Carregando...</p>;
  }

  return (
    <div className="max-w-2xl space-y-4 rounded-2xl border border-white/10 bg-white/5 p-5">
      <div className="flex items-start gap-3 rounded-lg border border-cyan-400/15 bg-cyan-400/5 p-3 text-xs leading-relaxed text-navy-100/65">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-cyan-300" />
        <p>
          A chave é criptografada antes de ser salva e nunca volta para o
          navegador. No n8n, crie-a em{" "}
          <strong className="font-semibold text-navy-100/85">
            Settings → n8n API
          </strong>
          . Para esta central, habilite ao menos{" "}
          <code className="text-cyan-200">workflow:list</code> e{" "}
          <code className="text-cyan-200">execution:list</code>.
        </p>
      </div>

      {connection?.source === "environment" && (
        <p className="rounded-lg border border-amber-400/20 bg-amber-400/10 px-3 py-2 text-xs text-amber-100">
          A conexão atual veio do .env da VPS. Salve uma chave aqui para
          gerenciá-la pelas Configurações.
        </p>
      )}

      <div>
        <label className={labelCls} htmlFor="n8n-base-url">
          URL da instância n8n
        </label>
        <input
          id="n8n-base-url"
          className={inputCls}
          type="url"
          autoComplete="url"
          placeholder="https://n8n.suaempresa.com.br"
          value={baseUrl}
          onChange={(event) => {
            setBaseUrl(event.target.value);
            setHealth(null);
          }}
        />
        <p className="mt-1 text-[11px] text-navy-100/35">
          Informe a URL da instância. Se colar a URL terminando em /api/v1, ela
          também é aceita.
        </p>
      </div>

      <div>
        <label className={labelCls} htmlFor="n8n-api-key">
          API key do n8n
        </label>
        <div className="relative">
          <input
            id="n8n-api-key"
            className={`${inputCls} pr-10`}
            type={showKey ? "text" : "password"}
            autoComplete="off"
            placeholder={
              connection?.hasApiKey
                ? "Insira a chave para substituir a atual"
                : "Cole a API key criada no n8n"
            }
            value={apiKey}
            onChange={(event) => {
              setApiKey(event.target.value);
              setHealth(null);
            }}
          />
          <button
            type="button"
            onClick={() => setShowKey((value) => !value)}
            className="absolute inset-y-0 right-0 px-3 text-navy-100/40 transition-colors hover:text-white"
            aria-label={showKey ? "Ocultar API key" : "Mostrar API key"}
            title={showKey ? "Ocultar API key" : "Mostrar API key"}
          >
            {showKey ? (
              <EyeOff className="h-4 w-4" />
            ) : (
              <Eye className="h-4 w-4" />
            )}
          </button>
        </div>
        {connection?.hasApiKey && (
          <p className="mt-1 text-[11px] text-emerald-300/80">
            Uma API key já está salva com segurança. Deixe o campo vazio para
            testar a URL atual.
          </p>
        )}
      </div>

      {health && (
        <div
          className={`rounded-lg border px-3 py-2 text-sm ${
            health.connected
              ? "border-emerald-400/25 bg-emerald-400/10 text-emerald-100"
              : "border-red-400/25 bg-red-400/10 text-red-100"
          }`}
        >
          <div className="flex items-center gap-2 font-medium">
            {health.connected ? (
              <Check className="h-4 w-4" />
            ) : (
              <CircleAlert className="h-4 w-4" />
            )}
            {health.connected
              ? `Conexão confirmada${health.httpStatus ? ` · HTTP ${health.httpStatus}` : ""}.`
              : "A conexão não foi confirmada."}
          </div>
          {health.error && (
            <p className="mt-1 text-xs opacity-90">{health.error}</p>
          )}
        </div>
      )}

      {error && <p className="text-xs text-red-300">{error}</p>}

      <div className="flex flex-wrap items-center gap-3 pt-1">
        <button
          type="button"
          onClick={test}
          disabled={testing || saving}
          className="inline-flex items-center gap-2 rounded-lg border border-cyan-400/35 px-4 py-2 text-sm font-semibold text-cyan-200 transition-colors hover:bg-cyan-400/10 disabled:opacity-50"
        >
          {testing ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Wifi className="h-4 w-4" />
          )}
          {testing ? "Testando..." : "Testar conexão"}
        </button>
        <button
          type="button"
          onClick={save}
          disabled={saving || testing}
          className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-cyan-500 to-blue-500 px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-50"
        >
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          {saving ? "Salvando..." : "Salvar conexão"}
        </button>
        {saved && (
          <span className="inline-flex items-center gap-1.5 text-xs text-emerald-300">
            <Check className="h-3.5 w-3.5" /> Salvo com segurança
          </span>
        )}
      </div>
    </div>
  );
}
