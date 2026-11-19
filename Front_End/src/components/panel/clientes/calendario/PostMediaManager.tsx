"use client";

import { useRef, useState } from "react";
import { Film, Loader2, Star, Upload, X } from "lucide-react";
import type { ContentPostMediaDTO } from "@backend/lib/calendario-editorial/types";

interface PostMediaManagerProps {
  clientId: string;
  postId: string;
  media: ContentPostMediaDTO[];
  onChange: (media: ContentPostMediaDTO[]) => void;
}

const mediaUrl = (clientId: string, postId: string, mediaId: string) =>
  `/api/painel/clientes/${clientId}/calendario/${postId}/midia/${mediaId}`;

/** Capa/carrossel/vídeo de um item do calendário. A posição 0 é sempre a capa. */
export function PostMediaManager({
  clientId,
  postId,
  media,
  onChange,
}: PostMediaManagerProps) {
  const [uploading, setUploading] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const uploadFiles = async (files: FileList) => {
    setUploading(true);
    setError(null);
    try {
      let current = media;
      for (const file of Array.from(files)) {
        const form = new FormData();
        form.append("file", file);
        const res = await fetch(
          `/api/painel/clientes/${clientId}/calendario/${postId}/midia`,
          { method: "POST", body: form },
        );
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || "Erro ao enviar mídia");
        current = [...current, json.media];
        onChange(current);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao enviar mídia");
    } finally {
      setUploading(false);
    }
  };

  const remove = async (mediaId: string) => {
    setRemovingId(mediaId);
    setError(null);
    try {
      const res = await fetch(
        `/api/painel/clientes/${clientId}/calendario/${postId}/midia/${mediaId}`,
        { method: "DELETE" },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Erro ao remover mídia");
      // Reindexa as posições localmente (o backend já renumerou no banco).
      onChange(
        media
          .filter((m) => m.id !== mediaId)
          .map((m, index) => ({ ...m, position: index })),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao remover mídia");
    } finally {
      setRemovingId(null);
    }
  };

  return (
    <div>
      <label className="mb-1 block text-xs font-medium text-navy-100/60">
        Mídia (capa, carrossel ou vídeo)
      </label>

      {media.length > 0 && (
        <div className="mb-3 grid grid-cols-3 gap-2 sm:grid-cols-4">
          {media.map((m, index) => (
            <div
              key={m.id}
              className="group relative aspect-square overflow-hidden rounded-lg border border-white/10 bg-navy-950/60"
            >
              {m.kind === "image" ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={mediaUrl(clientId, postId, m.id)}
                  loading="lazy"
                  decoding="async"
                  alt={m.fileName}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center gap-1 px-1 text-navy-100/50">
                  <Film className="h-5 w-5" />
                  <span className="truncate text-[9px]">{m.fileName}</span>
                </div>
              )}
              {index === 0 && (
                <span className="absolute left-1 top-1 inline-flex items-center gap-0.5 rounded bg-cyan-500/90 px-1 py-0.5 text-[9px] font-semibold text-navy-950">
                  <Star className="h-2.5 w-2.5" /> Capa
                </span>
              )}
              <button
                type="button"
                onClick={() => remove(m.id)}
                disabled={removingId === m.id}
                title="Remover"
                className="absolute right-1 top-1 rounded-full bg-black/60 p-1 text-white opacity-0 transition-opacity hover:bg-red-500/80 group-hover:opacity-100 disabled:opacity-100"
              >
                {removingId === m.id ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <X className="h-3 w-3" />
                )}
              </button>
            </div>
          ))}
        </div>
      )}

      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        disabled={uploading}
        className="inline-flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-sm font-medium text-navy-100/80 transition-colors hover:bg-white/5 hover:text-white disabled:opacity-50"
      >
        {uploading ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <Upload className="h-4 w-4" />
        )}
        {uploading ? "Enviando..." : "Adicionar mídia"}
      </button>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime"
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) uploadFiles(e.target.files);
          e.target.value = "";
        }}
      />
      {error && <p className="mt-2 text-xs text-red-400">{error}</p>}
      <p className="mt-2 text-xs text-navy-100/40">
        A primeira mídia é a capa exibida no calendário. Imagens até 8MB, vídeos
        até 100MB.
      </p>
    </div>
  );
}
