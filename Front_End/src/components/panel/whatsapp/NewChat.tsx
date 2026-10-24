"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, Loader2, Search, UserPlus } from "lucide-react";
import type { SpaceId } from "@backend/lib/spaces/config";
import { checkNumber, fetchContacts } from "@backend/lib/whatsapp/client";
import { jidToNumber } from "@backend/lib/whatsapp/ui";
import type { WaContact } from "@backend/lib/whatsapp/types";
import { useWhatsApp } from "./WhatsAppProvider";
import { ContactAvatar } from "./ContactAvatar";

/** Nova conversa: iniciar por número (valida no WhatsApp) ou escolher um contato. */
export function NewChat({
  account,
  showBack,
}: {
  account: SpaceId;
  showBack?: boolean;
}) {
  const { openChat } = useWhatsApp();
  const [number, setNumber] = useState("");
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [contacts, setContacts] = useState<WaContact[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetchContacts(account)
      .then((cs) => {
        if (active) {
          setContacts(cs);
          setLoading(false);
        }
      })
      .catch(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [account]);

  const startByNumber = async () => {
    const digits = number.replace(/\D/g, "");
    if (!digits) return;
    setChecking(true);
    setError(null);
    try {
      const res = await checkNumber(account, digits);
      if (res.exists && res.jid) {
        openChat(res.jid);
      } else {
        setError("Esse número não está no WhatsApp.");
      }
    } catch {
      setError("Não foi possível validar o número.");
    } finally {
      setChecking(false);
    }
  };

  const q = search.trim().toLowerCase();
  const filtered = contacts.filter((c) => {
    if (!q) return true;
    return (
      (c.name ?? "").toLowerCase().includes(q) ||
      (c.notify ?? "").toLowerCase().includes(q) ||
      jidToNumber(c.id).includes(q)
    );
  });

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-white/10 bg-navy-950/30 px-3 py-2">
        {showBack && (
          <button
            type="button"
            onClick={() => openChat(null)}
            aria-label="Voltar"
            className="rounded-lg p-1 text-navy-100/60 transition-colors hover:bg-white/10 hover:text-white"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
        )}
        <p className="text-sm font-medium text-white">Nova conversa</p>
      </div>

      <div className="space-y-2 border-b border-white/10 p-3">
        <p className="text-[11px] font-medium uppercase tracking-wider text-navy-100/40">
          Iniciar por número
        </p>
        <div className="flex gap-2">
          <input
            value={number}
            onChange={(e) => setNumber(e.target.value)}
            inputMode="tel"
            placeholder="Ex.: 55 54 99999-9999"
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void startByNumber();
              }
            }}
            className="flex-1 rounded-lg border border-white/10 bg-navy-900 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-emerald-500/50 focus:outline-none"
          />
          <button
            type="button"
            onClick={() => void startByNumber()}
            disabled={checking || !number.replace(/\D/g, "")}
            className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-500 disabled:opacity-50"
          >
            {checking ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <UserPlus className="h-4 w-4" />
            )}
            Iniciar
          </button>
        </div>
        {error && <p className="text-xs text-red-300">{error}</p>}
      </div>

      <div className="border-b border-white/10 p-2">
        <div className="flex items-center gap-2 rounded-lg bg-navy-900 px-2.5 py-1.5">
          <Search className="h-4 w-4 text-navy-100/30" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar contato"
            className="w-full bg-transparent text-sm text-white placeholder:text-navy-100/30 focus:outline-none"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto">
        {loading ? (
          <div className="flex justify-center py-6">
            <Loader2 className="h-5 w-5 animate-spin text-navy-100/30" />
          </div>
        ) : filtered.length === 0 ? (
          <p className="py-6 text-center text-xs text-navy-100/40">
            {contacts.length === 0
              ? "Sem contatos sincronizados ainda."
              : "Nenhum contato encontrado."}
          </p>
        ) : (
          <ul className="divide-y divide-white/5">
            {filtered.map((c) => {
              const name = c.name || c.notify || jidToNumber(c.id);
              return (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => openChat(c.id)}
                    className="flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-white/5"
                  >
                    <ContactAvatar
                      account={account}
                      jid={c.id}
                      name={name}
                      size={36}
                    />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-white">
                        {name}
                      </p>
                      <p className="truncate text-[11px] text-navy-100/40">
                        {jidToNumber(c.id)}
                      </p>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
