"use client";

import { useEffect, useMemo, useRef } from "react";
import { Film, Star, Upload, X } from "lucide-react";

interface PendingMediaPickerProps {
  files: File[];
  onChange: (files: File[]) => void;
  disabled?: boolean;
}

/**
 * Seleção de mídia ANTES do item existir (sem ID pra fazer upload ainda) —
 * fica só em memória no navegador. `PostFormModal` envia esses arquivos ao
 * backend logo depois que o item é criado (ver handleSubmit).
 */
export function PendingMediaPicker({
  files,
  onChange,
  disabled,
}: PendingMediaPickerProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  const previews = useMemo(
    () =>
      files.map((file) => ({
        file,
        url: file.type.startsWith("image/") ? URL.createObjectURL(file) : null,
      })),
    [files],
  );

  useEffect(() => {
    return () => {
      previews.forEach((p) => p.url && URL.revokeObjectURL(p.url));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previews]);

  return (
    <div>
      <label className="mb-1 block text-xs font-medium text-navy-100/60">
        Mídia (capa, carrossel ou vídeo)
      </label>

      {previews.length > 0 && (
        <div className="mb-3 grid grid-cols-3 gap-2 sm:grid-cols-4">
          {previews.map(({ file, url }, index) => (
            <div
              key={`${file.name}-${index}`}
              className="group relative aspect-square overflow-hidden rounded-lg border border-white/10 bg-navy-950/60"
            >
              {url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={url}
                  alt={file.name}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center gap-1 px-1 text-navy-100/50">
                  <Film className="h-5 w-5" />
                  <span className="truncate text-[9px]">{file.name}</span>
                </div>
              )}
              {index === 0 && (
                <span className="absolute left-1 top-1 inline-flex items-center gap-0.5 rounded bg-cyan-500/90 px-1 py-0.5 text-[9px] font-semibold text-navy-950">
                  <Star className="h-2.5 w-2.5" /> Capa
                </span>
              )}
              <button
                type="button"
                onClick={() => onChange(files.filter((_, i) => i !== index))}
                title="Remover"
                className="absolute right-1 top-1 rounded-full bg-black/60 p-1 text-white opacity-0 transition-opacity hover:bg-red-500/80 group-hover:opacity-100"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          ))}
        </div>
      )}

      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        disabled={disabled}
        className="inline-flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-sm font-medium text-navy-100/80 transition-colors hover:bg-white/5 hover:text-white disabled:opacity-50"
      >
        <Upload className="h-4 w-4" />
        Adicionar mídia
      </button>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime"
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) {
            onChange([...files, ...Array.from(e.target.files)]);
          }
          e.target.value = "";
        }}
      />
      <p className="mt-2 text-xs text-navy-100/40">
        A primeira mídia é a capa exibida no calendário. Enviada ao salvar —
        imagens até 8MB, vídeos até 100MB.
      </p>
    </div>
  );
}
