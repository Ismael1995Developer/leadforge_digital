"use client";

/**
 * Cliente do projeto (Rodada 3, §3) — só leitura por padrão; admin pode
 * trocar. "Projeto interno / sem cliente" é o texto padrão quando não há
 * vínculo, coerente com o resto do app (nenhum select de cliente aparece
 * pré-marcado com um valor que não existe).
 *
 * Lista de clientes é carregada SOB DEMANDA, só ao clicar "Trocar" — mesmo
 * padrão de `handleOpenKickoffMeeting` em TarefaForm (nunca um fetch extra
 * no load normal do detalhe do projeto, que a maioria só vem LER).
 */

import { useState } from "react";
import { Building2, Loader2 } from "lucide-react";

interface ClientOption {
  id: string;
  companyName: string;
}

export function ProjectClientControl({
  projectId,
  client,
  canEdit,
  onChanged,
}: {
  projectId: string;
  client: ClientOption | null;
  /** Só admin — mesma régua de quem cria projeto e mexe no portal público. */
  canEdit: boolean;
  onChanged: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [options, setOptions] = useState<ClientOption[] | null>(null);
  const [selected, setSelected] = useState(client?.id ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function startEdit() {
    setError(null);
    setSelected(client?.id ?? "");
    setEditing(true);
    if (options) return;
    try {
      const res = await fetch("/api/painel/planejamentos/opcoes");
      const j = await res.json().catch(() => null);
      setOptions(j?.options?.clients ?? []);
    } catch {
      setOptions([]);
    }
  }

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/painel/planejamentos/${projectId}/cliente`,
        {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ clientId: selected || null }),
        },
      );
      const j = await res.json().catch(() => null);
      if (!res.ok) {
        setError(j?.error || "Não foi possível alterar o cliente.");
        return;
      }
      setEditing(false);
      onChanged();
    } catch {
      setError("Falha de conexão.");
    } finally {
      setSaving(false);
    }
  }

  if (!editing) {
    return (
      <p className="mt-2 flex flex-wrap items-center gap-2 text-xs text-navy-100/60">
        <Building2 className="h-3.5 w-3.5 shrink-0" aria-hidden />
        {client ? (
          <span>
            Cliente:{" "}
            <strong className="text-white">{client.companyName}</strong>
          </span>
        ) : (
          <span>Projeto interno / sem cliente</span>
        )}
        {canEdit && (
          <button
            type="button"
            onClick={startEdit}
            className="text-cyan-300 underline-offset-2 hover:text-cyan-200 hover:underline"
          >
            Trocar
          </button>
        )}
      </p>
    );
  }

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
      <Building2
        className="h-3.5 w-3.5 shrink-0 text-navy-100/60"
        aria-hidden
      />
      {options === null ? (
        <span className="text-navy-100/40">Carregando clientes…</span>
      ) : (
        <select
          aria-label="Cliente do projeto"
          value={selected}
          disabled={saving}
          onChange={(e) => setSelected(e.target.value)}
          className="rounded-md border border-white/10 bg-navy-950/60 px-2 py-1 text-xs text-white"
        >
          <option value="">Projeto interno (sem cliente)</option>
          {options.map((c) => (
            <option key={c.id} value={c.id}>
              {c.companyName}
            </option>
          ))}
        </select>
      )}
      <button
        type="button"
        onClick={save}
        disabled={saving || options === null}
        className="inline-flex items-center gap-1 rounded-md border border-emerald-400/40 px-2 py-1 font-medium text-emerald-300 hover:bg-emerald-400/10 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {saving && <Loader2 className="h-3 w-3 animate-spin" />}
        Salvar
      </button>
      <button
        type="button"
        onClick={() => setEditing(false)}
        disabled={saving}
        className="text-navy-100/60 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
      >
        Cancelar
      </button>
      {error && (
        <span role="alert" className="text-red-300">
          {error}
        </span>
      )}
    </div>
  );
}
