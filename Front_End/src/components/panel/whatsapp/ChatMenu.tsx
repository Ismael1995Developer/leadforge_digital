"use client";

import { useEffect, useRef, useState } from "react";
import {
  Archive,
  ArchiveRestore,
  Bell,
  BellOff,
  CircleDot,
  MailOpen,
  MoreVertical,
  Pencil,
  Pin,
  PinOff,
  Trash2,
  UserPlus,
} from "lucide-react";
import { cn } from "@/utils/utils";
import type { WaChat } from "@backend/lib/whatsapp/types";

/** Botão "mais ações" de um item da lista: fixar, silenciar, ler/não lida, arquivar, renomear, criar cliente, apagar. */
export function ChatMenu({
  chat,
  canCreateClient,
  onTogglePin,
  onToggleMute,
  onToggleRead,
  onToggleArchive,
  onRename,
  onCreateClient,
  onDelete,
}: {
  chat: WaChat;
  /** Se o espaço ativo tem módulo de Clientes (esconde a ação senão). */
  canCreateClient: boolean;
  onTogglePin: () => void;
  onToggleMute: () => void;
  onToggleRead: () => void;
  onToggleArchive: () => void;
  onRename: () => void;
  onCreateClient: () => void;
  onDelete: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node))
        setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  const run = (fn: () => void) => (e: React.MouseEvent) => {
    e.stopPropagation();
    setOpen(false);
    fn();
  };

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        aria-label="Mais ações"
        className={cn(
          "rounded-full p-1 text-navy-100/40 opacity-0 transition-opacity hover:bg-white/10 hover:text-white group-hover:opacity-100",
          open && "opacity-100",
        )}
      >
        <MoreVertical className="h-4 w-4" />
      </button>

      {open && (
        <div className="absolute right-0 top-full z-10 mt-1 w-52 overflow-hidden rounded-xl border border-white/10 bg-navy-900 py-1 text-sm shadow-2xl">
          <MenuItem
            icon={chat.pinned ? PinOff : Pin}
            label={chat.pinned ? "Desfixar conversa" : "Fixar conversa"}
            onClick={run(onTogglePin)}
          />
          <MenuItem
            icon={chat.muted ? Bell : BellOff}
            label={
              chat.muted ? "Reativar notificações" : "Silenciar notificações"
            }
            onClick={run(onToggleMute)}
          />
          <MenuItem
            icon={chat.unread > 0 ? MailOpen : CircleDot}
            label={
              chat.unread > 0 ? "Marcar como lida" : "Marcar como não lida"
            }
            onClick={run(onToggleRead)}
          />
          <MenuItem
            icon={chat.archived ? ArchiveRestore : Archive}
            label={chat.archived ? "Desarquivar" : "Arquivar"}
            onClick={run(onToggleArchive)}
          />
          <MenuItem
            icon={Pencil}
            label="Renomear contato"
            onClick={run(onRename)}
          />
          {canCreateClient && (
            <MenuItem
              icon={UserPlus}
              label="Criar cliente no CRM"
              onClick={run(onCreateClient)}
            />
          )}
          <MenuItem
            icon={Trash2}
            label="Apagar conversa"
            danger
            onClick={run(onDelete)}
          />
        </div>
      )}
    </div>
  );
}

function MenuItem({
  icon: Icon,
  label,
  onClick,
  danger,
}: {
  icon: typeof Pin;
  label: string;
  onClick: (e: React.MouseEvent) => void;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex w-full items-center gap-2 px-3 py-1.5 text-left transition-colors hover:bg-white/5",
        danger ? "text-red-300" : "text-navy-100/80",
      )}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" />
      {label}
    </button>
  );
}
