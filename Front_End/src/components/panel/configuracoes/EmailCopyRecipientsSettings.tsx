"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, Plus, UserX } from "lucide-react";
import {
  EMAIL_EVENT_KEYS,
  EMAIL_EVENTS,
  isCcDispatchSupported,
  type EmailEventKey,
} from "@backend/lib/email/events";
import type { ClientScope } from "@backend/lib/spaces/config";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40 disabled:opacity-50";

interface RecipientDto {
  id: string;
  space: string;
  clientId: string | null;
  name: string;
  email: string;
  active: boolean;
  eventKeys: EmailEventKey[];
}

interface ClientOption {
  id: string;
  companyName: string;
}

const MATRIX_KEYS = EMAIL_EVENT_KEYS.filter(
  (k) =>
    EMAIL_EVENTS[k].status === "AVAILABLE" ||
    EMAIL_EVENTS[k].status === "RESERVED",
);

function eventCheckable(key: EmailEventKey): boolean {
  return isCcDispatchSupported(key);
}

/**
 * Matriz Destinatários em cópia — Etapa 5.
 */
export function EmailCopyRecipientsSettings({
  clientScope,
  spaceName,
}: {
  clientScope: ClientScope;
  spaceName: string;
}) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [spaceWide, setSpaceWide] = useState<RecipientDto[]>([]);
  const [clientScoped, setClientScoped] = useState<RecipientDto[]>([]);
  const [clients, setClients] = useState<ClientOption[]>([]);
  const [selectedClientId, setSelectedClientId] = useState<string>("");
  const [savingId, setSavingId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");
  const [newEmail, setNewEmail] = useState("");
  /** Em MULTI: true = criar no Client selecionado; false = Space-wide. */
  const [addForClient, setAddForClient] = useState(false);

  const isMulti = clientScope === "MULTI_CLIENT";
  const isNone = clientScope === "NONE";

  const load = useCallback(async () => {
    if (isNone) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const q =
        isMulti && selectedClientId
          ? `?clientId=${encodeURIComponent(selectedClientId)}`
          : "";
      const res = await fetch(
        `/api/painel/configuracoes/email/destinatarios${q}`,
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          json.error || "Não foi possível carregar destinatários.",
        );
      }
      setSpaceWide(json.spaceWide ?? []);
      setClientScoped(json.clientScoped ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao carregar.");
    } finally {
      setLoading(false);
    }
  }, [isMulti, isNone, selectedClientId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!isMulti) return;
    void (async () => {
      try {
        const res = await fetch("/api/painel/clientes?all=1");
        const json = await res.json().catch(() => ({}));
        if (res.ok) {
          setClients(
            (json.clients ?? []).map(
              (c: { id: string; companyName: string }) => ({
                id: c.id,
                companyName: c.companyName,
              }),
            ),
          );
        }
      } catch {
        /* seletor vazio — a API de destinatários ainda funciona Space-wide */
      }
    })();
  }, [isMulti]);

  const toggleEvent = async (row: RecipientDto, key: EmailEventKey) => {
    if (!eventCheckable(key) || !row.active) return;
    const has = row.eventKeys.includes(key);
    const next = has
      ? row.eventKeys.filter((k) => k !== key)
      : [...row.eventKeys, key];
    setSavingId(row.id);
    setError(null);
    try {
      const res = await fetch(
        `/api/painel/configuracoes/email/destinatarios/${encodeURIComponent(row.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ eventKeys: next }),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Falha ao atualizar.");
      await load();
      setOk("Matriz atualizada");
      setTimeout(() => setOk(null), 2000);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao salvar.");
    } finally {
      setSavingId(null);
    }
  };

  const toggleActive = async (row: RecipientDto) => {
    setSavingId(row.id);
    setError(null);
    try {
      const res = await fetch(
        `/api/painel/configuracoes/email/destinatarios/${encodeURIComponent(row.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ active: !row.active }),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Falha ao atualizar.");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao salvar.");
    } finally {
      setSavingId(null);
    }
  };

  const addRecipient = async () => {
    setAdding(true);
    setError(null);
    try {
      const body: {
        name: string;
        email: string;
        clientId?: string | null;
        eventKeys: string[];
      } = {
        name: newName,
        email: newEmail,
        eventKeys: [],
      };
      if (isMulti && addForClient) {
        if (!selectedClientId) {
          throw new Error("Selecione um Client para adicionar destinatário.");
        }
        body.clientId = selectedClientId;
      } else {
        body.clientId = null;
      }
      const res = await fetch("/api/painel/configuracoes/email/destinatarios", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Falha ao criar.");
      setNewName("");
      setNewEmail("");
      await load();
      setOk("Destinatário adicionado");
      setTimeout(() => setOk(null), 2000);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao criar.");
    } finally {
      setAdding(false);
    }
  };

  const matrixHeaders = useMemo(
    () =>
      MATRIX_KEYS.map((key) => ({
        key,
        label: EMAIL_EVENTS[key].label,
        short: EMAIL_EVENTS[key].label.split(" ")[0] ?? key,
        checkable: eventCheckable(key),
      })),
    [],
  );

  if (isNone) {
    return (
      <div className="rounded-2xl border border-white/10 bg-white/5 p-4 text-sm text-navy-100/50">
        Este Space não usa destinatários de cópia da Central de E-mails.
      </div>
    );
  }

  const renderTable = (title: string, rows: RecipientDto[]) => (
    <div className="space-y-2">
      <h4 className="text-xs font-semibold uppercase tracking-wide text-navy-100/40">
        {title}
      </h4>
      {rows.length === 0 ? (
        <p className="text-xs text-navy-100/40">
          Nenhum destinatário nesta faixa.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-white/10">
          <table className="min-w-full text-left text-xs">
            <thead className="bg-navy-950/60 text-navy-100/50">
              <tr>
                <th className="sticky left-0 bg-navy-950/90 px-3 py-2 font-medium">
                  Destinatário
                </th>
                {matrixHeaders.map((h) => (
                  <th
                    key={h.key}
                    className="max-w-[4.5rem] px-1.5 py-2 text-center font-medium"
                    title={h.label}
                  >
                    <span className="line-clamp-2">{h.short}</span>
                  </th>
                ))}
                <th className="px-2 py-2 font-medium">Ativo</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr
                  key={row.id}
                  className={`border-t border-white/5 ${
                    row.active ? "" : "opacity-50"
                  }`}
                >
                  <td className="sticky left-0 bg-navy-950/80 px-3 py-2">
                    <div className="font-medium text-white">{row.name}</div>
                    <div className="text-navy-100/45">{row.email}</div>
                  </td>
                  {matrixHeaders.map((h) => {
                    const checked = row.eventKeys.includes(h.key);
                    const disabled =
                      !h.checkable || !row.active || savingId === row.id;
                    return (
                      <td key={h.key} className="px-1.5 py-2 text-center">
                        <input
                          type="checkbox"
                          className="h-3.5 w-3.5 accent-orange-400"
                          checked={checked}
                          disabled={disabled}
                          title={
                            h.checkable
                              ? h.label
                              : (EMAIL_EVENTS[h.key].ccBlockedNote ??
                                EMAIL_EVENTS[h.key].reservedNote ??
                                "Não configurável")
                          }
                          onChange={() => void toggleEvent(row, h.key)}
                          aria-label={`${row.name} — ${h.label}`}
                        />
                      </td>
                    );
                  })}
                  <td className="px-2 py-2">
                    <button
                      type="button"
                      disabled={savingId === row.id}
                      onClick={() => void toggleActive(row)}
                      className="inline-flex items-center gap-1 text-navy-100/60 hover:text-white"
                      title={row.active ? "Desativar" : "Reativar"}
                    >
                      {savingId === row.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <UserX className="h-3.5 w-3.5" />
                      )}
                      {row.active ? "On" : "Off"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-4 rounded-2xl border border-white/10 bg-white/5 p-4">
      <div>
        <h3 className="text-sm font-semibold text-white">
          Destinatários em cópia
        </h3>
        <p className="mt-1 text-xs text-navy-100/45">
          {isMulti
            ? `Space ${spaceName}: equipe interna (Space) e stakeholders por Client. Sem herança entre Clients.`
            : `Space ${spaceName}: destinatários do próprio Space (operação dedicada).`}
        </p>
      </div>

      {isMulti && (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="min-w-0 flex-1">
            <label
              className="mb-1 block text-xs text-navy-100/50"
              htmlFor="cc-client"
            >
              Cliente
            </label>
            <select
              id="cc-client"
              className={inputCls}
              value={selectedClientId}
              onChange={(e) => setSelectedClientId(e.target.value)}
            >
              <option value="">— Só equipe do Space —</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.companyName}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      {loading ? (
        <p className="flex items-center gap-2 text-sm text-navy-100/40">
          <Loader2 className="h-4 w-4 animate-spin" /> Carregando...
        </p>
      ) : (
        <>
          {renderTable(
            isMulti ? "Equipe / Space" : "Destinatários do Space",
            spaceWide,
          )}
          {isMulti &&
            selectedClientId &&
            renderTable("Cliente selecionado", clientScoped)}
        </>
      )}

      <div className="space-y-2 border-t border-white/10 pt-4">
        <p className="text-xs font-medium text-navy-100/60">
          + Adicionar destinatário
        </p>
        {isMulti && (
          <label className="flex items-center gap-2 text-xs text-navy-100/50">
            <input
              type="checkbox"
              checked={addForClient}
              disabled={!selectedClientId}
              onChange={(e) => setAddForClient(e.target.checked)}
              className="accent-orange-400"
            />
            Vincular ao Client selecionado (senão: equipe do Space)
          </label>
        )}
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            className={inputCls}
            placeholder="Nome"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            aria-label="Nome do destinatário"
          />
          <input
            className={inputCls}
            placeholder="email@empresa.com"
            type="email"
            value={newEmail}
            onChange={(e) => setNewEmail(e.target.value)}
            aria-label="E-mail do destinatário"
          />
          <button
            type="button"
            disabled={adding || !newName.trim() || !newEmail.trim()}
            onClick={() => void addRecipient()}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            {adding ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Plus className="h-4 w-4" />
            )}
            Adicionar
          </button>
        </div>
      </div>

      {error && (
        <p role="alert" className="text-xs text-red-400">
          {error}
        </p>
      )}
      {ok && (
        <p role="status" className="text-xs text-emerald-300">
          {ok}
        </p>
      )}
    </div>
  );
}
