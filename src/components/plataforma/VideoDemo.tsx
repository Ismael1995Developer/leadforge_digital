"use client";

import { useState } from "react";
import { Play, VideoOff } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "../ui/Dialog";

/**
 * Player de demonstração (60-90s) sob demanda: o iframe só monta quando o
 * modal abre, para não custar LCP/JS na carga inicial da LP. Sem autoplay
 * com som. `videoDemoUrl` vem do banco (Comercial > Website, editável sem
 * deploy) — enquanto vazio, mostra um espaço reservado em vez de embutir uma
 * URL inválida (mesmo padrão do placeholder em ArteWhatsApp.tsx).
 */
export function VideoDemo({
  videoDemoUrl,
  videoDemoTitle,
}: {
  videoDemoUrl: string;
  videoDemoTitle: string;
}) {
  const [open, setOpen] = useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-2 text-sm font-semibold text-navy-100/70 transition-colors hover:text-white"
      >
        <span className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/25">
          <Play className="h-3.5 w-3.5" />
        </span>
        Ver demonstração (60-90s)
      </button>

      <DialogContent className="max-w-3xl border-white/10 bg-navy-950 p-0">
        <DialogTitle className="sr-only">
          {videoDemoTitle ||
            "Demonstração: LeadForge Flow atendendo no WhatsApp"}
        </DialogTitle>
        <div className="aspect-video w-full overflow-hidden rounded-2xl">
          {open && videoDemoUrl ? (
            <iframe
              src={videoDemoUrl}
              title={videoDemoTitle || "Demonstração LeadForge Flow"}
              allow="fullscreen"
              className="h-full w-full"
            />
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center gap-3 border-2 border-dashed border-white/15 p-6 text-center">
              <VideoOff className="h-8 w-8 text-navy-100/40" />
              <p className="text-sm font-medium text-navy-100/60">
                Vídeo de demonstração ainda não publicado
              </p>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
