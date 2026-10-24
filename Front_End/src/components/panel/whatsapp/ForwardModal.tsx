"use client";

import { useState } from "react";
import { Search } from "lucide-react";
import type { SpaceId } from "@backend/lib/spaces/config";
import { formatStamp, isGroupJid, jidToNumber } from "@backend/lib/whatsapp/ui";
import type { WaMessage } from "@backend/lib/whatsapp/types";
import { Modal } from "@frontend/components/panel/Modal";
import { useWhatsApp } from "./WhatsAppProvider";
import { ContactAvatar } from "./ContactAvatar";

/** Modal de encaminhar: escolhe uma conversa existente como destino. */
export function ForwardModal({
  account,
  message,
  onClose,
}: {
  account: SpaceId;
  message: WaMessage;
  onClose: () => void;
}) {
  const { chatsOf, forwardMessage } = useWhatsApp();
  const chats = chatsOf(account);
  const [search, setSearch] = useState("");
  const [sendingTo, setSendingTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const q = search.trim().toLowerCase();
  const filtered = chats.filter(
    (c) =>
      !q || c.name.toLowerCase().includes(q) || jidToNumber(c.id).includes(q),
  );

  const pick = async (toJid: string) => {
    setSendingTo(toJid);
    setError(null);
    try {
      await forwardMessage(account, message.id, toJid);
      onClose();
    } catch {
      setError("Não foi possível encaminhar a mensagem.");
      setSendingTo(null);
    }
  };

  return (
    <Modal title="Encaminhar mensagem" onClose={onClose}>
      <div className="space-y-3">
        <div className="rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-xs text-navy-100/60">
          <p className="truncate">
            {message.deleted
              ? "Mensagem apagada"
              : message.text || "Mídia/anexo"}
          </p>
        </div>

        <div className="flex items-center gap-2 rounded-lg bg-navy-900 px-2.5 py-1.5">
          <Search className="h-4 w-4 shrink-0 text-navy-100/30" />
          <input
            autoFocus
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar conversa"
            className="w-full bg-transparent text-sm text-white placeholder:text-navy-100/30 focus:outline-none"
          />
        </div>

        {error && <p className="text-xs text-red-300">{error}</p>}

        <div className="max-h-80 overflow-y-auto">
          {filtered.length === 0 ? (
            <p className="py-6 text-center text-xs text-navy-100/40">
              Nenhuma conversa encontrada.
            </p>
          ) : (
            <ul className="divide-y divide-white/5">
              {filtered.map((chat) => {
                const isGroup = chat.isGroup || isGroupJid(chat.id);
                return (
                  <li key={chat.id}>
                    <button
                      type="button"
                      disabled={sendingTo !== null}
                      onClick={() => void pick(chat.id)}
                      className="flex w-full items-center gap-3 px-2 py-2.5 text-left transition-colors hover:bg-white/5 disabled:opacity-50"
                    >
                      <ContactAvatar
                        account={account}
                        jid={chat.id}
                        name={chat.name}
                        isGroup={isGroup}
                        size={36}
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-white">
                          {chat.name || jidToNumber(chat.id)}
                        </p>
                        <p className="truncate text-[11px] text-navy-100/40">
                          {formatStamp(chat.timestamp)}
                        </p>
                      </div>
                      {sendingTo === chat.id && (
                        <span className="text-[11px] text-emerald-300">
                          Enviando…
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </Modal>
  );
}
