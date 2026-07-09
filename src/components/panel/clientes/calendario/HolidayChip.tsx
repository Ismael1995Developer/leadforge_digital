"use client";

import { HolidayIcon } from "./icons";

interface HolidayChipProps {
  nome: string;
  onClick: () => void;
}

/**
 * Chip de data comemorativa — só referência (não é um ContentPost salvo).
 * Clicar abre o popup de criar post já sugerindo o nome da data na descrição.
 */
export function HolidayChip({ nome, onClick }: HolidayChipProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={`${nome} — clique para criar um post`}
      className="flex w-full items-center gap-1 truncate rounded border border-pink-400/30 bg-pink-400/10 px-1.5 py-0.5 text-left text-[11px] font-medium text-pink-200 transition-colors hover:brightness-125"
    >
      <HolidayIcon className="h-3 w-3 shrink-0" />
      <span className="truncate">{nome}</span>
    </button>
  );
}
