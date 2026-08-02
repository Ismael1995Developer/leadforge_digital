"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Smile } from "lucide-react";
import type { EmojiClickData, Theme } from "emoji-picker-react";

const Picker = dynamic(() => import("emoji-picker-react"), {
  ssr: false,
  loading: () => (
    <div className="flex h-80 items-center justify-center text-xs text-navy-100/50">
      Carregando emojis…
    </div>
  ),
});

export function EmojiPicker({ onPick }: { onPick: (emoji: string) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const handlePick = (emoji: EmojiClickData) => {
    onPick(emoji.emoji);
    setOpen(false);
  };

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        title="Emojis"
        aria-label="Emojis"
        aria-expanded={open}
        className="rounded-lg p-2 text-navy-100/50 transition-colors hover:bg-white/5 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Smile className="h-5 w-5" aria-hidden="true" />
      </button>

      {open && (
        <div className="absolute bottom-full left-0 z-20 mb-2 overflow-hidden rounded-xl border border-white/10 bg-navy-900 shadow-2xl">
          <Picker
            onEmojiClick={handlePick}
            theme={"dark" as Theme}
            lazyLoadEmojis
            searchPlaceHolder="Buscar emoji"
            previewConfig={{ showPreview: false }}
            width={320}
            height={390}
          />
        </div>
      )}
    </div>
  );
}
