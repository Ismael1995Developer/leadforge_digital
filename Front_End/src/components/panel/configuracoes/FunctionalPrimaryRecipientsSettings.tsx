"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Lock, RotateCcw, Save } from "lucide-react";
import type { ClientScope } from "@backend/lib/spaces/config";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40 disabled:opacity-50";

interface PurposeRow {
  purpose: string;
  label: string;
  status: "AVAILABLE" | "RESERVED";
  primaryOverrideAllowed: boolean;
  blockedNote: string | null;
  configuredEmail: string | null;
  configuredName: string | null;
  active: boolean;
  clientDefaultEmail: string | null;
  effectiveEmail: string | null;
  effectiveSource: "FUNCTIONAL" | "CLIENT_DEFAULT" | "NONE";
}

interface ClientOption {
  id: string;
  companyName: string;
}

/**
 * Destinatários principais por finalidade — Etapa 12.
 * Sempre exige Client explícito (também em DEDICATED_CLIENT).
 */
export function FunctionalPrimaryRecipientsSettings({
  clientScope,
  spaceName,
}: {
  clientScope: ClientScope;
  spaceName: string;
}) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [clients, setClients] = useState<ClientOption[]>([]);
  const [selectedClientId, setSelectedClientId] = useState("");
  const [purposes, setPurposes] = useState<PurposeRow[]>([]);
  const [clientDefaultEmail, setClientDefaultEmail] = useState<string | null>(
    null,
  );
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [savingPurpose, setSavingPurpose] = useState<string | null>(null);

  const isNone = clientScope === "NONE";

  const loadClients = useCallback(async () => {
    if (isNone) return;
    try {
      const res = await fetch("/api/painel/clientes?all=1");
      const json = await res.json().catch(() => ({}));
      if (!res.ok) return;
      const list = (json.clients ?? json.items ?? []) as unknown;
      if (!Array.isArray(list)) return;
      setClients(
        list
          .map((c) => {
            const row = c as { id?: string; companyName?: string };
            if (!row.id || !row.companyName) return null;
            return { id: row.id, companyName: row.companyName };
          })
          .filter((c): c is ClientOption => Boolean(c)),
      );
    } catch {
      // lista auxiliar — falha não bloqueia a seção
    }
  }, [isNone]);

  const load = useCallback(async () => {
    if (isNone) {
      setLoading(false);
      return;
    }
    if (!selectedClientId) {
      setPurposes([]);
      setClientDefaultEmail(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/painel/configuracoes/email/destinatarios-principais?clientId=${encodeURIComponent(selectedClientId)}`,
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          json.error || "Não foi possível carregar destinatários principais.",
        );
      }
      const rows = (json.client?.purposes ?? []) as PurposeRow[];
      setPurposes(rows);
      setClientDefaultEmail(json.client?.clientDefaultEmail ?? null);
      const next: Record<string, string> = {};
      for (const p of rows) {
        next[p.purpose] = p.configuredEmail ?? "";
      }
      setDrafts(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao carregar.");
    } finally {
      setLoading(false);
    }
  }, [isNone, selectedClientId]);

  useEffect(() => {
    void loadClients();
  }, [loadClients]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (purpose: string) => {
    setSavingPurpose(purpose);
    setError(null);
    setOk(null);
    try {
      const res = await fetch(
        "/api/painel/configuracoes/email/destinatarios-principais",
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            clientId: selectedClientId,
            purpose,
            email: drafts[purpose] ?? "",
          }),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.error || "Não foi possível salvar.");
      }
      setOk("Destinatário principal atualizado.");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao salvar.");
    } finally {
      setSavingPurpose(null);
    }
  };

  const restore = async (purpose: string) => {
    setSavingPurpose(purpose);
    setError(null);
    setOk(null);
    try {
      const q = new URLSearchParams({
        clientId: selectedClientId,
        purpose,
      });
      const res = await fetch(
        `/api/painel/configuracoes/email/destinatarios-principais?${q}`,
        { method: "DELETE" },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.error || "Não foi possível restaurar.");
      }
      setOk("Padrão do cadastro restaurado.");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao restaurar.");
    } finally {
      setSavingPurpose(null);
    }
  };

  if (isNone) {
    return (
      <div className="rounded-2xl border border-white/10 bg-white/5 px-4 py-3">
        <h2 className="text-sm font-semibold text-white">
          Destinatários principais
        </h2>
        <p className="mt-1 text-xs text-navy-100/50">
          Este Space não usa clientes da Central de E-mails.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-2xl border border-white/10 bg-white/5 px-4 py-4">
      <div>
        <h2 className="text-sm font-semibold text-white">
          Destinatários principais
        </h2>
        <p className="mt-1 text-xs text-navy-100/50">
          Endereço principal por finalidade para o Client selecionado em{" "}
          <strong className="text-navy-100/70">{spaceName}</strong>. Distinto da
          cópia (CC). Regra: e-mail funcional configurado, senão o e-mail do
          cadastro.
        </p>
      </div>

      <div>
        <label className="mb-1 block text-xs font-medium text-navy-100/60">
          Cliente
        </label>
        <select
          className={inputCls}
          value={selectedClientId}
          onChange={(e) => setSelectedClientId(e.target.value)}
        >
          <option value="">Selecione um cliente…</option>
          {clients.map((c) => (
            <option key={c.id} value={c.id}>
              {c.companyName}
            </option>
          ))}
        </select>
      </div>

      {error ? (
        <p className="text-xs text-red-300" role="alert">
          {error}
        </p>
      ) : null}
      {ok ? (
        <p className="text-xs text-emerald-300" role="status">
          {ok}
        </p>
      ) : null}

      {!selectedClientId ? (
        <p className="text-xs text-navy-100/40">
          Selecione um cliente para ver e configurar finalidades.
        </p>
      ) : loading ? (
        <div className="flex items-center gap-2 text-xs text-navy-100/50">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          Carregando…
        </div>
      ) : (
        <ul className="space-y-3">
          {purposes.map((p) => {
            const statusLabel =
              p.effectiveSource === "FUNCTIONAL"
                ? "Usando e-mail financeiro / personalizado"
                : p.effectiveSource === "CLIENT_DEFAULT"
                  ? "Usando e-mail principal do cadastro"
                  : "Sem e-mail (nenhum envio possível)";
            const financeLabel =
              p.purpose === "FINANCE" && p.effectiveSource === "FUNCTIONAL"
                ? "Usando e-mail financeiro"
                : statusLabel;

            return (
              <li
                key={p.purpose}
                className="rounded-xl border border-white/10 bg-navy-950/40 p-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-medium text-white">{p.label}</p>
                    <p className="mt-0.5 text-[11px] text-navy-100/45">
                      Padrão do cadastro:{" "}
                      {clientDefaultEmail || p.clientDefaultEmail || "—"}
                    </p>
                    <p className="mt-0.5 text-[11px] text-navy-100/55">
                      Status: {financeLabel}
                    </p>
                    {p.effectiveEmail ? (
                      <p className="mt-0.5 text-[11px] text-orange-200/80">
                        Será usado: {p.effectiveEmail}
                        {p.effectiveSource === "FUNCTIONAL"
                          ? " (personalizado)"
                          : " (padrão do cadastro)"}
                      </p>
                    ) : null}
                  </div>
                  {!p.primaryOverrideAllowed ? (
                    <span className="inline-flex items-center gap-1 rounded-md bg-white/5 px-2 py-1 text-[10px] text-navy-100/50">
                      <Lock className="h-3 w-3" />
                      Reservado
                    </span>
                  ) : null}
                </div>

                {!p.primaryOverrideAllowed ? (
                  <p className="mt-2 text-xs text-navy-100/45">
                    {p.blockedNote ||
                      "Não configurável nesta etapa por envolver link de ação."}
                  </p>
                ) : (
                  <div className="mt-3 space-y-2">
                    <label className="block text-xs text-navy-100/60">
                      E-mail específico
                      <input
                        className={`${inputCls} mt-1`}
                        type="email"
                        autoComplete="off"
                        placeholder="financeiro@cliente.com"
                        value={drafts[p.purpose] ?? ""}
                        onChange={(e) =>
                          setDrafts((d) => ({
                            ...d,
                            [p.purpose]: e.target.value,
                          }))
                        }
                      />
                    </label>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={savingPurpose === p.purpose}
                        onClick={() => void save(p.purpose)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-orange-500/90 px-3 py-1.5 text-xs font-semibold text-white hover:bg-orange-500 disabled:opacity-50"
                      >
                        {savingPurpose === p.purpose ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Save className="h-3.5 w-3.5" />
                        )}
                        Salvar
                      </button>
                      <button
                        type="button"
                        disabled={
                          savingPurpose === p.purpose || !p.configuredEmail
                        }
                        onClick={() => void restore(p.purpose)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-xs text-navy-100/80 hover:bg-white/5 disabled:opacity-40"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Restaurar padrão
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
