"use client";

import { Search } from "lucide-react";

/** Botão na sidebar que abre a Captura Rápida (também acessível por Cmd/Ctrl+K). */
export function PaletteHint() {
  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new Event("leadforge:open-palette"))}
      className="flex w-full items-center gap-2.5 rounded-lg border border-white/10 px-3 py-2 text-sm text-navy-100/60 transition-colors hover:bg-white/5 hover:text-white"
    >
      <Search className="h-4 w-4" />
      <span className="flex-1 text-left">Captura rápida</span>
      <kbd className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-medium text-navy-100/50">
        ⌘K
      </kbd>
    </button>
  );
}
