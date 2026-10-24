"use client";

import { useState } from "react";
import type { SpaceId } from "@backend/lib/spaces/config";
import type { WaChat } from "@backend/lib/whatsapp/types";
import { Modal } from "@frontend/components/panel/Modal";
import { useWhatsApp } from "./WhatsAppProvider";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-emerald-400/60 focus:outline-none focus:ring-1 focus:ring-emerald-400/40";

/** Define (ou remove) um nome customizado para o contato/conversa. */
export function RenameContactModal({
  account,
  chat,
  onClose,
}: {
  account: SpaceId;
  chat: WaChat;
  onClose: () => void;
}) {
  const { setChatName } = useWhatsApp();
  const [name, setName] = useState(chat.customName ?? chat.name);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (value: string) => {
    setSaving(true);
    setError(null);
    try {
      await setChatName(account, chat.id, value.trim());
      onClose();
    } catch {
      setError("Não foi possível renomear o contato.");
      setSaving(false);
    }
  };

  return (
    <Modal title="Renomear contato" onClose={onClose}>
      <div className="space-y-3">
        <div>
          <label className="mb-1 block text-xs font-medium text-navy-100/60">
            Nome exibido
          </label>
          <input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Nome do contato"
            className={inputCls}
          />
        </div>

        {error && <p className="text-xs text-red-300">{error}</p>}

        <div className="flex items-center justify-between gap-3 pt-1">
          {chat.customName && (
            <button
              type="button"
              onClick={() => void save("")}
              disabled={saving}
              className="text-xs text-navy-100/50 underline-offset-2 transition-colors hover:text-white hover:underline disabled:opacity-50"
            >
              Usar nome original do WhatsApp
            </button>
          )}
          <div className="ml-auto flex gap-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg px-4 py-2 text-sm font-medium text-navy-100/60 transition-colors hover:text-white"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => void save(name)}
              disabled={saving || !name.trim()}
              className="rounded-lg bg-gradient-to-r from-emerald-600 to-emerald-500 px-5 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-50"
            >
              {saving ? "Salvando..." : "Salvar"}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
