"use client";

import { useState } from "react";
import { Play } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@frontend/components/ui/Dialog";
import { isEmbedVideoUrl } from "@backend/lib/shared/url";

/** Gravação local empacotada no repo — mesmo padrão de fallback de
 *  PlataformaEmAcao.tsx (videoFunilUrl/videoTarefasUrl). */
const DEFAULT_VIDEO_URL = "/imgs/crm-whatsapp-ia/demo-whatsapp-oficial.mp4";

/**
 * Player de demonstração (60-90s) sob demanda: o player só monta quando o
 * modal abre, para não custar LCP/JS na carga inicial da LP. Sem autoplay
 * com som. `videoDemoUrl` vem do banco (Comercial > Website, editável sem
 * deploy) — vazio usa a gravação local (`DEFAULT_VIDEO_URL`) em vez de um
 * placeholder "ainda não publicado".
 *
 * Aceita tanto um embed do YouTube/Vimeo (`<iframe>`) quanto um MP4 direto
 * (`<video>`, local ou enviado pelo painel) — mesma distinção de
 * `InlineVideoCard`, via `isEmbedVideoUrl`. Antes desta correção qualquer MP4
 * direto ia pro `<iframe>` e o modal ficava em branco.
 */
export function VideoDemo({
  videoDemoUrl,
  videoDemoTitle,
}: {
  videoDemoUrl: string;
  videoDemoTitle: string;
}) {
  const [open, setOpen] = useState(false);
  const effectiveUrl = videoDemoUrl || DEFAULT_VIDEO_URL;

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
            "Demonstração: CRM com WhatsApp e IA atendendo no WhatsApp"}
        </DialogTitle>
        <div className="aspect-video w-full overflow-hidden rounded-2xl">
          {open && isEmbedVideoUrl(effectiveUrl) ? (
            <iframe
              src={effectiveUrl}
              title={videoDemoTitle || "Demonstração do CRM com WhatsApp e IA"}
              allow="fullscreen"
              className="h-full w-full"
            />
          ) : open ? (
            <video
              src={effectiveUrl}
              controls
              autoPlay
              playsInline
              className="h-full w-full object-cover"
            />
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
