"use client";

/**
 * Bloco operacional do Postiz na ficha do cliente.
 *
 * Não é "mais um card de ID + salvar" como as outras integrações: aqui o que
 * importa é o ESTADO — o cliente pode publicar agora, e se não, de quem é a
 * próxima ação. O cálculo desse estado mora em `postiz-ui-status.ts`, para as
 * três telas que dependem dele não discordarem entre si.
 *
 * A regra visível: nenhuma conta é escolhida automaticamente. Os rádios só
 * aparecem marcados quando existe escolha persistida no backend — mesmo com
 * uma única conta na rede, alguém confirma.
 */

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronRight,
  Facebook,
  Instagram,
  Loader2,
  Lock,
  Send,
} from "lucide-react";
import {
  resolvePostizStatus,
  type PostizStatusTone,
  type PostizUiStatus,
} from "@backend/lib/social-publications/postiz-ui-status";

type Network = "FACEBOOK" | "INSTAGRAM" | "UNSUPPORTED";

interface Channel {
  externalIntegrationId: string;
  provider: string;
  network: Network;
  displayName: string;
  connected: boolean;
  supported: boolean;
}

interface Selection {
  externalIntegrationId: string;
  displayName: string;
}

interface PostizDTO {
  provider: "LEGACY" | "POSTIZ";
  configured: boolean;
  enabled: boolean;
  groupName: string | null;
  entitlement: "ACTIVE" | "INACTIVE";
  globalConfigured: boolean;
  available: boolean;
  channels: Channel[];
  selections: Partial<Record<"FACEBOOK" | "INSTAGRAM", Selection>>;
  error?: { status: string; message: string };
}

interface Group {
  id: string;
  name: string;
}

const SELECTABLE: { channel: "FACEBOOK" | "INSTAGRAM"; label: string }[] = [
  { channel: "FACEBOOK", label: "Facebook" },
  { channel: "INSTAGRAM", label: "Instagram" },
];

const NETWORK_ICON = { FACEBOOK: Facebook, INSTAGRAM: Instagram } as const;

const TONE_BADGE: Record<PostizStatusTone, string> = {
  ok: "bg-emerald-500/15 text-emerald-300",
  warn: "bg-amber-500/15 text-amber-300",
  error: "bg-red-500/15 text-red-300",
  neutral: "bg-white/10 text-navy-100/60",
};

/** Bolinha + texto: o status nunca depende só da cor (acessibilidade). */
function StatusBadge({ status }: { status: PostizUiStatus }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONE_BADGE[status.tone]}`}
    >
      <span aria-hidden="true">●</span>
      {status.label}
    </span>
  );
}

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1">
      <span className="text-xs text-navy-100/45">{label}</span>
      <span className="text-right text-xs font-medium text-white">{value}</span>
    </div>
  );
}

export function PostizSection({ clientId }: { clientId: string }) {
  const [data, setData] = useState<PostizDTO | null>(null);
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [groupDraft, setGroupDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [showConfig, setShowConfig] = useState(false);
  const [feedback, setFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/painel/clientes/${clientId}/postiz`);
      setData(res.ok ? ((await res.json()).postiz ?? null) : null);
    } catch {
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [clientId]);

  useEffect(() => {
    load();
  }, [load]);

  const loadGroups = async () => {
    setBusy("groups");
    setFeedback(null);
    try {
      const res = await fetch("/api/painel/configuracoes/postiz/groups");
      const json = await res.json();
      if (res.ok) setGroups(json.groups ?? []);
      else
        setFeedback({
          ok: false,
          text: json.error ?? "Não foi possível listar os grupos.",
        });
    } finally {
      setBusy(null);
    }
  };

  const saveGroup = async (enabled: boolean) => {
    setBusy("group");
    setFeedback(null);
    try {
      const res = await fetch(`/api/painel/clientes/${clientId}/postiz`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ groupId: groupDraft, enabled }),
      });
      const json = await res.json();
      if (res.ok) {
        setFeedback({
          ok: true,
          text: enabled
            ? `Postiz ativo para “${json.postiz?.groupName ?? "grupo"}”.`
            : "Postiz desativado. O cliente volta ao fluxo legado.",
        });
        await load();
      } else {
        setFeedback({
          ok: false,
          text: json.error ?? "Não foi possível salvar.",
        });
      }
    } finally {
      setBusy(null);
    }
  };

  const selectChannel = async (
    channel: "FACEBOOK" | "INSTAGRAM",
    externalIntegrationId: string,
  ) => {
    setBusy(`${channel}:${externalIntegrationId}`);
    setFeedback(null);
    try {
      const res = await fetch(
        `/api/painel/clientes/${clientId}/postiz/canais`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ channel, externalIntegrationId }),
        },
      );
      const json = await res.json();
      if (res.ok) {
        setFeedback({
          ok: true,
          text: `${channel === "FACEBOOK" ? "Facebook" : "Instagram"} publica por “${json.selection?.displayName ?? "conta"}”.`,
        });
        await load();
      } else {
        setFeedback({
          ok: false,
          text: json.error ?? "Não foi possível salvar a escolha.",
        });
      }
    } finally {
      setBusy(null);
    }
  };

  const testConnection = async () => {
    setBusy("test");
    setFeedback(null);
    try {
      const res = await fetch("/api/painel/configuracoes/postiz/test", {
        method: "POST",
      });
      const json = await res.json();
      const health = json.health;
      setFeedback({
        ok: Boolean(health?.connected),
        text: health?.message ?? "Não foi possível validar a conexão.",
      });
      if (health?.connected) await load();
    } finally {
      setBusy(null);
    }
  };

  if (loading) {
    return (
      <section
        aria-busy="true"
        className="mt-6 rounded-xl border border-white/10 bg-white/5 p-5"
      >
        <div className="flex items-center gap-2 text-sm text-navy-100/40">
          <Loader2 className="h-4 w-4 animate-spin" />
          Carregando publicação em redes sociais...
        </div>
        <div className="mt-4 space-y-2" aria-hidden="true">
          <div className="h-3 w-2/5 animate-pulse rounded bg-white/5" />
          <div className="h-3 w-1/3 animate-pulse rounded bg-white/5" />
        </div>
      </section>
    );
  }

  if (!data) {
    return (
      <section className="mt-6 rounded-xl border border-white/10 bg-white/5 p-5">
        <p className="inline-flex items-center gap-1.5 text-sm text-amber-300">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          Não foi possível carregar o estado da publicação em redes sociais.
        </p>
        <button
          type="button"
          onClick={() => {
            setLoading(true);
            load();
          }}
          className="mt-3 rounded-lg border border-white/10 px-3 py-1.5 text-sm font-medium text-navy-100/70 transition-colors hover:bg-white/5"
        >
          Tentar de novo
        </button>
      </section>
    );
  }

  const status = resolvePostizStatus(data);
  const actionKinds = new Set(status.actions.map((a) => a.kind));
  const canConfigure = data.entitlement === "ACTIVE" && data.globalConfigured;

  return (
    <section className="mt-6 rounded-xl border border-white/10 bg-white/5 p-5">
      <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/5 text-orange-400/80">
            <Send className="h-4.5 w-4.5" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-white">
              Publicação em redes sociais
            </p>
            <p className="text-xs text-navy-100/40">
              Postiz — publicação e agendamento. Não é integração de anúncios.
            </p>
          </div>
        </div>
        <StatusBadge status={status} />
      </header>

      <p className="mb-4 rounded-lg border border-white/10 bg-navy-950/30 p-3 text-xs text-navy-100/70">
        {status.description}
      </p>

      <div className="mb-4 divide-y divide-white/5 rounded-lg border border-white/10 bg-navy-950/20 px-3 py-1">
        <Field
          label="Cliente habilitado"
          value={data.entitlement === "ACTIVE" ? "Sim" : "Não contratado"}
        />
        <Field label="Group Postiz" value={data.groupName ?? "—"} />
        <Field label="Motor de publicação" value={status.providerLabel} />
      </div>

      {/* Canais escolhidos — visão de leitura, sempre que houver escolha. */}
      {data.provider === "POSTIZ" && data.available && (
        <div className="mb-4">
          <p className="mb-2 text-xs font-semibold text-navy-100/70">Canais</p>
          <div className="space-y-1.5">
            {SELECTABLE.map(({ channel, label }) => {
              const selected = data.selections[channel];
              const Icon = NETWORK_ICON[channel];
              const options = data.channels.filter(
                (c) => c.network === channel,
              );
              return (
                <div
                  key={channel}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-navy-950/30 px-3 py-2 text-xs"
                >
                  <span className="inline-flex items-center gap-1.5 text-navy-100/70">
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    {label}
                  </span>
                  {selected ? (
                    <span className="inline-flex items-center gap-1.5 text-white">
                      {selected.displayName}
                      <Check
                        className="h-3.5 w-3.5 text-emerald-300"
                        aria-label="conta escolhida"
                      />
                    </span>
                  ) : (
                    <span className="text-amber-300">
                      {options.length === 0
                        ? "nenhuma conta no grupo"
                        : `${options.length} disponível(is) — escolha necessária`}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Ações: só as que fazem sentido no estado atual. */}
      <div className="flex flex-wrap items-center gap-2">
        {canConfigure && (
          <button
            type="button"
            onClick={() => {
              setShowConfig((v) => !v);
              if (!showConfig && groups === null) loadGroups();
            }}
            aria-expanded={showConfig}
            className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500/90 px-3 py-1.5 text-sm font-semibold text-navy-950 transition-colors hover:bg-cyan-400"
          >
            {actionKinds.has("link-group")
              ? "Vincular cliente"
              : "Configurar canais"}
            <ChevronRight
              className={`h-3.5 w-3.5 transition-transform ${showConfig ? "rotate-90" : ""}`}
            />
          </button>
        )}

        {actionKinds.has("test-connection") && (
          <button
            type="button"
            onClick={testConnection}
            disabled={busy === "test"}
            className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/30 px-3 py-1.5 text-sm font-medium text-cyan-300 transition-colors hover:bg-cyan-500/10 disabled:opacity-50"
          >
            {busy === "test" && (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            )}
            Testar conexão
          </button>
        )}

        {status.actions
          .filter((action) => !action.enabled)
          .map((action) => (
            <span
              key={action.kind}
              title={action.disabledReason}
              className="inline-flex cursor-not-allowed items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-sm font-medium text-navy-100/35"
            >
              <Lock className="h-3.5 w-3.5" />
              {action.label}
            </span>
          ))}
      </div>

      {status.actions.some((a) => !a.enabled && a.disabledReason) && (
        <p className="mt-2 text-xs text-navy-100/45">
          {status.actions.find((a) => !a.enabled)?.disabledReason}
        </p>
      )}

      {/* Passo a passo de configuração — grupo primeiro, contas depois. */}
      {showConfig && canConfigure && (
        <div className="mt-4 space-y-4 rounded-lg border border-cyan-400/20 bg-navy-950/35 p-4">
          <div>
            <label
              htmlFor="postiz-group"
              className="mb-1 block text-xs font-medium text-navy-100/60"
            >
              1. Grupo / cliente no Postiz
            </label>
            <div className="flex flex-wrap items-center gap-2">
              {groups === null ? (
                <button
                  type="button"
                  onClick={loadGroups}
                  disabled={busy === "groups"}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/30 px-3 py-1.5 text-sm font-medium text-cyan-300 transition-colors hover:bg-cyan-500/10 disabled:opacity-50"
                >
                  {busy === "groups" && (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  )}
                  Carregar grupos
                </button>
              ) : (
                <>
                  <select
                    id="postiz-group"
                    value={groupDraft}
                    onChange={(e) => setGroupDraft(e.target.value)}
                    className="min-w-[13rem] max-w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-cyan-400/50 focus:outline-none"
                  >
                    <option value="">Selecione um grupo...</option>
                    {groups.map((group) => (
                      <option key={group.id} value={group.id}>
                        {group.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => saveGroup(true)}
                    disabled={!groupDraft || busy === "group"}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500/90 px-3 py-1.5 text-sm font-semibold text-navy-950 transition-colors hover:bg-cyan-400 disabled:opacity-50"
                  >
                    {busy === "group" && (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    )}
                    Vincular e ativar
                  </button>
                  {data.provider === "POSTIZ" && (
                    <button
                      type="button"
                      onClick={() => saveGroup(false)}
                      disabled={!groupDraft || busy === "group"}
                      title="Volta este cliente para o fluxo legado (N8N/Meta)"
                      className="rounded-lg border border-white/10 px-3 py-1.5 text-sm font-medium text-navy-100/70 transition-colors hover:bg-white/5 disabled:opacity-50"
                    >
                      Desativar
                    </button>
                  )}
                </>
              )}
            </div>
            {groups !== null && groups.length === 0 && (
              <p className="mt-1.5 text-xs text-amber-300">
                Nenhum grupo encontrado na conta Postiz da LeadForge.
              </p>
            )}
          </div>

          {data.provider === "POSTIZ" && data.available && (
            <div>
              <p className="mb-2 text-xs font-medium text-navy-100/60">
                2. Conta que publica em cada rede
              </p>
              <div className="space-y-4">
                {SELECTABLE.map(({ channel, label }) => {
                  const options = data.channels.filter(
                    (c) => c.network === channel,
                  );
                  const selected = data.selections[channel];
                  const Icon = NETWORK_ICON[channel];

                  return (
                    <fieldset key={channel}>
                      <legend className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-navy-100/70">
                        <Icon className="h-3.5 w-3.5" />
                        {label}
                      </legend>

                      {options.length === 0 ? (
                        <p className="text-xs text-navy-100/35">
                          Nenhuma conta desta rede no grupo.
                        </p>
                      ) : (
                        <div className="space-y-1.5">
                          {options.map((option) => {
                            const isSelected =
                              selected?.externalIntegrationId ===
                              option.externalIntegrationId;
                            const key = `${channel}:${option.externalIntegrationId}`;
                            const blocked =
                              !option.connected || !option.supported;
                            return (
                              <label
                                key={option.externalIntegrationId}
                                className={`flex flex-wrap items-center gap-2.5 rounded-lg border px-3 py-2 text-sm ${
                                  isSelected
                                    ? "border-emerald-500/40 bg-emerald-500/10"
                                    : "border-white/10 bg-navy-950/30"
                                } ${blocked ? "opacity-50" : "cursor-pointer hover:border-cyan-400/40"}`}
                              >
                                <input
                                  type="radio"
                                  name={`postiz-${channel}`}
                                  checked={isSelected}
                                  disabled={blocked || busy === key}
                                  onChange={() =>
                                    selectChannel(
                                      channel,
                                      option.externalIntegrationId,
                                    )
                                  }
                                  className="h-3.5 w-3.5 shrink-0 accent-cyan-400"
                                />
                                <span className="text-white">
                                  {option.displayName}
                                </span>
                                {!option.connected && (
                                  <span className="text-xs text-amber-300">
                                    desconectada no Postiz
                                  </span>
                                )}
                                {busy === key && (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-300" />
                                )}
                                {isSelected && (
                                  <Check className="ml-auto h-3.5 w-3.5 shrink-0 text-emerald-300" />
                                )}
                              </label>
                            );
                          })}
                        </div>
                      )}

                      {options.length > 1 && !selected && (
                        <p className="mt-1.5 text-xs text-amber-300">
                          {options.length} contas nesta rede — escolha qual
                          publica.
                        </p>
                      )}
                    </fieldset>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {data.error && (
        <p
          role="alert"
          className="mt-3 flex items-start gap-1.5 text-xs text-red-400"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {data.error.message}
        </p>
      )}

      {feedback && (
        <p
          role="status"
          className={`mt-3 text-xs ${feedback.ok ? "text-emerald-300" : "text-red-400"}`}
        >
          {feedback.ok ? "✓" : "✕"} {feedback.text}
        </p>
      )}
    </section>
  );
}
