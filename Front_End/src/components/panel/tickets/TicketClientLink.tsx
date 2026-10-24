"use client";

/**
 * Vínculo do chamado com o Client.
 *
 * `TicketClientSelect` é o campo — usado dentro do formulário da triagem e no
 * card do chamado. `TicketClientLinkEditor` é o card: para chamado já triado
 * que ficou sem Client (ou com o Client errado), com o próprio botão de
 * salvar.
 *
 * As opções e a pré-seleção vêm do servidor (`GET .../cliente`); a gravação
 * é revalidada lá. Esconder o editor do colaborador não é o controle de
 * acesso — a rota é admin.
 */

import { useEffect, useState } from "react";
import Link from "next/link";
import { Building2, Check, Loader2 } from "lucide-react";
import type { TicketClientLinkDTO } from "@backend/lib/tickets/client-link";

const NO_CLIENT_HINT =
  "Sem cliente, as horas deste chamado não entram no fechamento mensal.";

export function TicketClientSelect({
  id,
  link,
  value,
  onChange,
  className,
  disabled,
}: {
  id: string;
  link: TicketClientLinkDTO;
  value: string;
  onChange: (clientId: string) => void;
  className: string;
  disabled?: boolean;
}) {
  return (
    <>
      <select
        id={id}
        className={className}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled || Boolean(link.lockedReason)}
      >
        <option value="">Sem cliente</option>
        {link.options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.active ? o.companyName : `${o.companyName} (inativo)`}
          </option>
        ))}
      </select>
      {link.lockedReason ? (
        <p className="mt-1 text-[11px] text-amber-300">{link.lockedReason}</p>
      ) : link.options.length === 0 ? (
        <p className="mt-1 text-[11px] text-amber-300">
          Nenhum cliente ativo neste espaço. Cadastre ou ative o cliente em{" "}
          <Link href="/dashboard/clientes" className="underline">
            Clientes
          </Link>
          .
        </p>
      ) : !value ? (
        <p className="mt-1 text-[11px] text-amber-300">{NO_CLIENT_HINT}</p>
      ) : null}
    </>
  );
}

/** Lê o vínculo do chamado. `null` enquanto carrega ou se falhou. */
export function useTicketClientLink(ticketId: string, enabled: boolean) {
  const [link, setLink] = useState<TicketClientLinkDTO | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    setFailed(false);
    fetch(`/api/painel/tickets/${ticketId}/cliente`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!active) return;
        // Formato conferido: uma resposta inesperada vira "falhou", nunca um
        // seletor montado com dados pela metade.
        const value = j?.clientLink;
        if (value && Array.isArray(value.options)) setLink(value);
        else setFailed(true);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [ticketId, enabled]);

  return { link, failed, setLink };
}

export function TicketClientLinkEditor({
  ticketId,
  hasClient,
  fieldClassName,
  onSaved,
}: {
  ticketId: string;
  hasClient: boolean;
  fieldClassName: string;
  onSaved: () => void;
}) {
  const { link, failed, setLink } = useTicketClientLink(ticketId, true);
  // Sem Client o seletor já aparece aberto: é exatamente o caso a resolver.
  const [open, setOpen] = useState(!hasClient);
  const [value, setValue] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (failed) {
    return (
      <p className="text-[11px] text-red-300">
        Não foi possível carregar os clientes deste espaço.
      </p>
    );
  }
  if (!link || !link.enabled) return null;

  const chosen = value ?? link.suggestedClientId ?? "";

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="justify-self-start text-[11px] text-navy-100/50 underline hover:text-navy-100/80"
      >
        Trocar cliente
      </button>
    );
  }

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/painel/tickets/${ticketId}/cliente`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId: chosen || null }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json?.error || "Não foi possível salvar o cliente.");
        return;
      }
      if (json.clientLink) setLink(json.clientLink);
      setValue(null);
      setOpen(false);
      onSaved();
    } catch {
      setError("Sem resposta do servidor. O cliente não foi salvo.");
    } finally {
      setSaving(false);
    }
  }

  const unchanged = chosen === (link.currentClientId ?? "");

  return (
    <div className="rounded-lg border border-white/10 bg-navy-950/40 p-3">
      <label
        htmlFor="ticket-client"
        className="mb-1 flex items-center gap-1.5 text-xs font-medium text-navy-100/60"
      >
        <Building2 className="h-3.5 w-3.5 text-navy-100/40" />
        Cliente do chamado
      </label>
      <div className="flex gap-2">
        <div className="min-w-0 flex-1">
          <TicketClientSelect
            id="ticket-client"
            link={link}
            value={chosen}
            onChange={setValue}
            className={fieldClassName}
            disabled={saving}
          />
        </div>
        <button
          type="button"
          onClick={save}
          disabled={saving || unchanged || Boolean(link.lockedReason)}
          className="flex h-[38px] shrink-0 items-center gap-1.5 rounded-lg bg-emerald-500 px-3 text-xs font-semibold text-navy-950 hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {saving ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Check className="h-3.5 w-3.5" />
          )}
          Salvar
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-1 text-[11px] text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}
