"use client";

import { useEffect, useState, useCallback } from "react";
import {
  Target,
  Facebook,
  Instagram,
  Store,
  Megaphone,
  BarChart3,
  Loader2,
  Check,
  Trash2,
  Link2,
  Link2Off,
  AlertTriangle,
  RotateCcw,
} from "lucide-react";
import {
  INTEGRATION_PLATFORMS,
  INTEGRATION_PLATFORM_META,
  getIntegrationStatusLabel,
  type ClientIntegrationDTO,
  type ConfigurableIntegrationPlatform,
  type IntegrationStatus,
} from "@backend/lib/integracoes/types";
import { BoltenSection } from "./BoltenSection";
import { PostizSection } from "./PostizSection";

const PLATFORM_ICON: Record<
  ConfigurableIntegrationPlatform,
  React.ElementType
> = {
  META_ADS: Target,
  FACEBOOK_PAGE: Facebook,
  INSTAGRAM: Instagram,
  GOOGLE_BUSINESS: Store,
  GOOGLE_ADS: Megaphone,
  UMAMI: BarChart3,
};

const STATUS_STYLE: Record<IntegrationStatus, string> = {
  CONNECTED: "bg-emerald-500/15 text-emerald-300",
  PENDING: "bg-amber-500/15 text-amber-300",
  ERROR: "bg-red-500/15 text-red-300",
  DISABLED: "bg-white/10 text-navy-100/50",
};

interface Draft {
  externalId: string;
  externalName: string;
}

export function IntegracoesTab({ clientId }: { clientId: string }) {
  const [items, setItems] = useState<
    Record<string, ClientIntegrationDTO | undefined>
  >({});
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [loading, setLoading] = useState(true);
  const [savingPlatform, setSavingPlatform] = useState<string | null>(null);
  const [savedPlatform, setSavedPlatform] = useState<string | null>(null);
  const [testingPlatform, setTestingPlatform] = useState<string | null>(null);
  const [testMessage, setTestMessage] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  // `fetch` rejeita (TypeError "Failed to fetch") quando a requisição nem
  // chega ao servidor — dev server reiniciando, conexão caindo, offline.
  // Sem tratar, isso virava exceção não tratada no efeito e derrubava a aba
  // inteira no overlay de erro. Vira estado visível, com ação de recarregar.
  const [loadError, setLoadError] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const NETWORK_MESSAGE =
    "Sem resposta do servidor. Verifique a conexão e tente de novo.";

  const applyRows = useCallback((rows: ClientIntegrationDTO[]) => {
    const map: Record<string, ClientIntegrationDTO> = {};
    const nextDrafts: Record<string, Draft> = {};
    for (const p of INTEGRATION_PLATFORMS) {
      nextDrafts[p] = { externalId: "", externalName: "" };
    }
    for (const r of rows) {
      map[r.platform] = r;
      nextDrafts[r.platform] = {
        externalId: r.externalId ?? "",
        externalName: r.externalName ?? "",
      };
    }
    setItems(map);
    setDrafts(nextDrafts);
  }, []);

  const fetchIntegrations = useCallback(async () => {
    setLoading(true);
    setLoadError(false);
    try {
      const res = await fetch(`/api/painel/clientes/${clientId}/integracoes`);
      if (res.ok) {
        const json = await res.json();
        applyRows(json.integrations ?? []);
      } else {
        setLoadError(true);
      }
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, [clientId, applyRows]);

  useEffect(() => {
    fetchIntegrations();
  }, [fetchIntegrations]);

  const save = async (
    platform: ConfigurableIntegrationPlatform,
    overrides?: { status?: IntegrationStatus },
  ) => {
    setSavingPlatform(platform);
    setActionError(null);
    try {
      const draft = drafts[platform];
      const res = await fetch(`/api/painel/clientes/${clientId}/integracoes`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          platform,
          externalId: draft?.externalId ?? "",
          externalName: draft?.externalName ?? "",
          ...(overrides?.status ? { status: overrides.status } : {}),
        }),
      });
      if (res.ok) {
        const json = await res.json();
        setItems((prev) => ({ ...prev, [platform]: json.integration }));
        setSavedPlatform(platform);
        setTimeout(
          () => setSavedPlatform((p) => (p === platform ? null : p)),
          1500,
        );
      } else {
        const json = await res.json().catch(() => ({}));
        setActionError(json.error ?? "Não foi possível salvar.");
      }
    } catch {
      setActionError(NETWORK_MESSAGE);
    } finally {
      setSavingPlatform(null);
    }
  };

  const remove = async (platform: ConfigurableIntegrationPlatform) => {
    setSavingPlatform(platform);
    setActionError(null);
    try {
      const res = await fetch(
        `/api/painel/clientes/${clientId}/integracoes?platform=${platform}`,
        { method: "DELETE" },
      );
      if (res.ok) {
        setItems((prev) => ({ ...prev, [platform]: undefined }));
        setDrafts((prev) => ({
          ...prev,
          [platform]: { externalId: "", externalName: "" },
        }));
      } else {
        const json = await res.json().catch(() => ({}));
        setActionError(json.error ?? "Não foi possível remover.");
      }
    } catch {
      setActionError(NETWORK_MESSAGE);
    } finally {
      setSavingPlatform(null);
    }
  };

  const testUmamiConnection = async () => {
    setTestingPlatform("UMAMI");
    setTestMessage(null);
    try {
      const res = await fetch(`/api/painel/clientes/${clientId}/integracoes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ platform: "UMAMI" }),
      });
      const json = await res.json();
      if (res.ok) {
        applyRows(json.integrations ?? []);
        setTestMessage({
          ok: Boolean(json.result?.ok),
          text: json.result?.message ?? "Não foi possível validar a conexão.",
        });
      } else {
        setTestMessage({ ok: false, text: "Não foi possível testar agora." });
      }
    } catch {
      setTestMessage({ ok: false, text: NETWORK_MESSAGE });
    } finally {
      setTestingPlatform(null);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center gap-2 p-8 text-sm text-navy-100/40">
        <Loader2 className="h-4 w-4 animate-spin" />
        Carregando integrações...
      </div>
    );
  }

  // Sem isto, uma falha de rede deixava a aba com todos os cards vazios (sem
  // dizer por quê) ou derrubava tudo no overlay de erro.
  if (loadError) {
    return (
      <div className="rounded-xl border border-red-400/20 bg-red-500/10 p-6 text-center">
        <p className="inline-flex items-center gap-1.5 text-sm text-red-200">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          Não foi possível carregar as integrações deste cliente.
        </p>
        <p className="mx-auto mt-1 max-w-md text-xs text-navy-100/45">
          {NETWORK_MESSAGE}
        </p>
        <button
          type="button"
          onClick={fetchIntegrations}
          className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/30 px-3 py-1.5 text-sm font-medium text-cyan-300 transition-colors hover:bg-cyan-500/10"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Tentar de novo
        </button>
      </div>
    );
  }

  return (
    <div>
      <div className="mb-5 rounded-xl border border-cyan-500/15 bg-cyan-500/5 p-4 text-sm text-navy-100/70">
        Cadastre o identificador de cada conta do cliente. As automações do N8N
        são fixas — elas usam esses IDs para saber em qual conta agir. Ao trocar
        de cliente, só muda o que está aqui.
      </div>

      {actionError && (
        <p
          role="alert"
          className="mb-4 flex items-start gap-1.5 rounded-xl border border-red-400/20 bg-red-500/10 p-3 text-sm text-red-200"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          {actionError}
        </p>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {INTEGRATION_PLATFORMS.map((platform) => {
          const meta = INTEGRATION_PLATFORM_META[platform];
          const item = items[platform];
          const draft = drafts[platform] ?? {
            externalId: "",
            externalName: "",
          };
          const Icon = PLATFORM_ICON[platform];
          const status = item?.status ?? "PENDING";
          const configured = Boolean(item?.externalId);
          const isSaving = savingPlatform === platform;
          const isSaved = savedPlatform === platform;
          const effectiveStatus =
            platform === "UMAMI" && item?.lastError ? "ERROR" : status;

          return (
            <div
              key={platform}
              className="flex flex-col rounded-xl border border-white/10 bg-white/5 p-5"
            >
              <div className="mb-4 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/5 text-orange-400/80">
                    <Icon className="h-4.5 w-4.5" />
                  </span>
                  <span className="text-sm font-semibold text-white">
                    {meta.label}
                  </span>
                </div>
                {item && (
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_STYLE[effectiveStatus]}`}
                  >
                    {getIntegrationStatusLabel(
                      platform,
                      status,
                      item.lastError,
                    )}
                  </span>
                )}
              </div>

              <label className="mb-1 block text-xs font-medium text-navy-100/60">
                {meta.idLabel}
              </label>
              <input
                type="text"
                value={draft.externalId}
                placeholder={meta.placeholder}
                onChange={(e) =>
                  setDrafts((prev) => ({
                    ...prev,
                    [platform]: { ...draft, externalId: e.target.value },
                  }))
                }
                className="mb-1 w-full rounded-lg border border-white/10 bg-navy-950/40 px-3 py-2 text-sm text-white placeholder:text-navy-100/25 focus:border-cyan-400/50 focus:outline-none"
              />
              <p className="mb-3 text-xs text-navy-100/35">{meta.hint}</p>

              <label className="mb-1 block text-xs font-medium text-navy-100/60">
                Apelido (opcional)
              </label>
              <input
                type="text"
                value={draft.externalName}
                placeholder="Ex.: Conta principal"
                onChange={(e) =>
                  setDrafts((prev) => ({
                    ...prev,
                    [platform]: { ...draft, externalName: e.target.value },
                  }))
                }
                className="mb-3 w-full rounded-lg border border-white/10 bg-navy-950/40 px-3 py-2 text-sm text-white placeholder:text-navy-100/25 focus:border-cyan-400/50 focus:outline-none"
              />

              {item?.lastError && (
                <p className="mb-2 text-xs text-red-400">
                  Último erro: {item.lastError}
                </p>
              )}
              {item?.lastSyncAt && (
                <p className="mb-2 text-xs text-navy-100/40">
                  Última sincronização:{" "}
                  {new Date(item.lastSyncAt).toLocaleString("pt-BR")}
                </p>
              )}
              {platform === "UMAMI" && testMessage && (
                <p
                  className={`mb-2 text-xs ${
                    testMessage.ok ? "text-emerald-300" : "text-red-400"
                  }`}
                >
                  {testMessage.ok ? "✓" : "✕"} {testMessage.text}
                </p>
              )}

              <div className="mt-auto flex items-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => save(platform)}
                  disabled={isSaving}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500/90 px-3 py-1.5 text-sm font-semibold text-navy-950 transition-colors hover:bg-cyan-400 disabled:opacity-50"
                >
                  {isSaving ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : isSaved ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : null}
                  {isSaved ? "Salvo" : "Salvar"}
                </button>

                {configured &&
                  (status === "DISABLED" ? (
                    <button
                      type="button"
                      onClick={() =>
                        save(platform, {
                          status:
                            platform === "UMAMI" ? "PENDING" : "CONNECTED",
                        })
                      }
                      disabled={isSaving}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 px-3 py-1.5 text-sm font-medium text-emerald-300 transition-colors hover:bg-emerald-500/10 disabled:opacity-50"
                    >
                      <Link2 className="h-3.5 w-3.5" />
                      Ativar
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => save(platform, { status: "DISABLED" })}
                      disabled={isSaving}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-sm font-medium text-navy-100/70 transition-colors hover:bg-white/5 disabled:opacity-50"
                    >
                      <Link2Off className="h-3.5 w-3.5" />
                      Desligar
                    </button>
                  ))}

                {platform === "UMAMI" &&
                  configured &&
                  status !== "DISABLED" && (
                    <button
                      type="button"
                      onClick={testUmamiConnection}
                      disabled={isSaving || testingPlatform === "UMAMI"}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/30 px-3 py-1.5 text-sm font-medium text-cyan-300 transition-colors hover:bg-cyan-500/10 disabled:opacity-50"
                    >
                      {testingPlatform === "UMAMI" && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      )}
                      Testar conexão
                    </button>
                  )}

                {item && (
                  <button
                    type="button"
                    onClick={() => remove(platform)}
                    disabled={isSaving}
                    title="Remover integração"
                    className="ml-auto inline-flex items-center rounded-lg p-1.5 text-navy-100/30 transition-colors hover:bg-red-500/10 hover:text-red-300 disabled:opacity-50"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <PostizSection clientId={clientId} />
      <BoltenSection clientId={clientId} />
    </div>
  );
}
