"use client";

import { useEffect, useRef, useState } from "react";
import { Forward, MoreVertical, Reply, Trash2 } from "lucide-react";
import { cn } from "@/utils/utils";
import type { WaMessage } from "@backend/lib/whatsapp/types";

const QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏"];

/** Botão "mais ações" do balão: responder, encaminhar, reagir, apagar. */
export function MessageMenu({
  message,
  align,
  onReply,
  onForward,
  onReact,
  onDeleteMe,
  onDeleteEveryone,
}: {
  message: WaMessage;
  align: "left" | "right";
  onReply: () => void;
  onForward: () => void;
  onReact: (emoji: string) => void;
  onDeleteMe: () => void;
  onDeleteEveryone?: () => void;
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

  const myReaction = message.reactions?.find((r) => r.fromMe)?.emoji;

  const run = (fn: () => void) => {
    setOpen(false);
    fn();
  };

  return (
    <div ref={ref} className="relative shrink-0 self-start">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Mais ações"
        className={cn(
          "rounded-full p-1 text-navy-100/40 opacity-0 transition-opacity hover:bg-white/10 hover:text-white group-hover:opacity-100",
          open && "opacity-100",
        )}
      >
        <MoreVertical className="h-4 w-4" />
      </button>

      {open && (
        <div
          className={cn(
            "absolute top-full z-10 mt-1 w-44 overflow-hidden rounded-xl border border-white/10 bg-navy-900 py-1 text-sm shadow-2xl",
            align === "right" ? "right-0" : "left-0",
          )}
        >
          <div className="flex items-center justify-between gap-0.5 border-b border-white/10 px-1.5 py-1.5">
            {QUICK_REACTIONS.map((e) => (
              <button
                key={e}
                type="button"
                onClick={() => run(() => onReact(myReaction === e ? "" : e))}
                className={cn(
                  "flex h-7 w-7 items-center justify-center rounded-lg text-base transition-colors hover:bg-white/10",
                  myReaction === e && "bg-white/10",
                )}
              >
                {e}
              </button>
            ))}
          </div>
          <MenuItem
            icon={Reply}
            label="Responder"
            onClick={() => run(onReply)}
          />
          <MenuItem
            icon={Forward}
            label="Encaminhar"
            onClick={() => run(onForward)}
          />
          <MenuItem
            icon={Trash2}
            label="Apagar para mim"
            danger
            onClick={() => run(onDeleteMe)}
          />
          {onDeleteEveryone && (
            <MenuItem
              icon={Trash2}
              label="Apagar para todos"
              danger
              onClick={() => run(onDeleteEveryone)}
            />
          )}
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
  icon: typeof Reply;
  label: string;
  onClick: () => void;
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
