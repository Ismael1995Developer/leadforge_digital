"use client";

/**
 * Configuração do Postiz na ficha do cliente. Fica fora do grid genérico de
 * integrações porque o ID do grupo não é digitado: ele é escolhido de uma
 * lista que o backend confirma na conta Postiz.
 *
 * A regra visível aqui é "nenhuma escolha automática": os rádios só aparecem
 * marcados quando existe escolha PERSISTIDA. Ter uma única conta na rede não
 * a seleciona sozinha — o backend recusa publicar sem escolha explícita, e a
 * tela não finge que escolheu.
 */

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  Facebook,
  Instagram,
  Loader2,
  Send,
} from "lucide-react";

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

export function PostizSection({ clientId }: { clientId: string }) {
  const [data, setData] = useState<PostizDTO | null>(null);
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [groupDraft, setGroupDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/painel/clientes/${clientId}/postiz`);
      if (res.ok) {
        const json = await res.json();
        setData(json.postiz ?? null);
      } else {
        setData(null);
      }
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
      if (res.ok) {
        setGroups(json.groups ?? []);
      } else {
        setFeedback({
          ok: false,
          text: json.error ?? "Não foi possível listar os grupos.",
        });
      }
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
            ? `Postiz ativo para "${json.postiz?.groupName ?? "grupo"}".`
            : "Postiz desativado; o cliente volta ao fluxo legado.",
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
          text: `${channel === "FACEBOOK" ? "Facebook" : "Instagram"} publica por "${json.selection?.displayName ?? "conta"}".`,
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

  if (loading) {
    return (
      <div className="mt-6 flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 p-5 text-sm text-navy-100/40">
        <Loader2 className="h-4 w-4 animate-spin" />
        Carregando Postiz...
      </div>
    );
  }

  if (!data) return null;

  const active = data.provider === "POSTIZ";

  return (
    <div className="mt-6 rounded-xl border border-white/10 bg-white/5 p-5">
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/5 text-orange-400/80">
            <Send className="h-4.5 w-4.5" />
          </span>
          <div>
            <p className="text-sm font-semibold text-white">
              Postiz — publicação social
            </p>
            <p className="text-xs text-navy-100/40">
              {active
                ? `Grupo: ${data.groupName ?? "—"}`
                : "Cliente no fluxo legado (n8n/Meta)."}
            </p>
          </div>
        </div>
        <span
          className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
            active
              ? "bg-emerald-500/15 text-emerald-300"
              : "bg-white/10 text-navy-100/50"
          }`}
        >
          {active ? "Ativo" : "Legado"}
        </span>
      </div>

      <div className="mb-4 rounded-lg border border-cyan-500/15 bg-cyan-500/5 p-3 text-xs text-navy-100/70">
        A credencial do Postiz é global e fica só no servidor. Aqui grava-se
        apenas qual grupo pertence a este cliente e qual conta publica em cada
        rede — nenhuma conta é escolhida automaticamente.
      </div>

      <div className="mb-4">
        <label className="mb-1 block text-xs font-medium text-navy-100/60">
          Grupo / cliente no Postiz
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
              Carregar grupos do Postiz
            </button>
          ) : (
            <>
              <select
                value={groupDraft}
                onChange={(e) => setGroupDraft(e.target.value)}
                className="min-w-[14rem] rounded-lg border border-white/10 bg-navy-950/40 px-3 py-2 text-sm text-white focus:border-cyan-400/50 focus:outline-none"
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
              {active && (
                <button
                  type="button"
                  onClick={() => saveGroup(false)}
                  disabled={!groupDraft || busy === "group"}
                  className="inline-flex items-center rounded-lg border border-white/10 px-3 py-1.5 text-sm font-medium text-navy-100/70 transition-colors hover:bg-white/5 disabled:opacity-50"
                >
                  Desativar
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {active && data.error && (
        <p className="mb-3 flex items-start gap-1.5 text-xs text-red-400">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {data.error.message}
        </p>
      )}

      {active && data.available && (
        <div className="space-y-4">
          {SELECTABLE.map(({ channel, label }) => {
            const options = data.channels.filter(
              (item) => item.network === channel,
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
                      const blocked = !option.connected || !option.supported;

                      return (
                        <label
                          key={option.externalIntegrationId}
                          className={`flex items-center gap-2.5 rounded-lg border px-3 py-2 text-sm ${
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
                            className="h-3.5 w-3.5 accent-cyan-400"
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
                            <Check className="ml-auto h-3.5 w-3.5 text-emerald-300" />
                          )}
                        </label>
                      );
                    })}
                  </div>
                )}

                {options.length > 1 && !selected && (
                  <p className="mt-1.5 text-xs text-amber-300">
                    {options.length} contas nesta rede — escolha qual publica.
                  </p>
                )}
              </fieldset>
            );
          })}
        </div>
      )}

      {feedback && (
        <p
          className={`mt-3 text-xs ${
            feedback.ok ? "text-emerald-300" : "text-red-400"
          }`}
        >
          {feedback.ok ? "✓" : "✕"} {feedback.text}
        </p>
      )}
    </div>
  );
}
