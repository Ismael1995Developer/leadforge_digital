"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Palette, Upload, Trash2, Check, Loader2, Info } from "lucide-react";
import { PanelPage } from "@/components/panel/PanelPage";
import type { SpaceConfig } from "@/lib/spaces/config";

const MAX_KB = 256;

export function MarcaView({ space }: { space: SpaceConfig }) {
  const [logoData, setLogoData] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const fetchLogo = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/painel/marca");
      if (res.ok) {
        const j = await res.json();
        setLogoData(j.logoData ?? null);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchLogo();
  }, [fetchLogo]);

  const processFile = (file: File) => {
    setError(null);
    if (!file.type.startsWith("image/")) {
      setError("Selecione uma imagem (PNG, JPG, SVG ou WebP).");
      return;
    }
    if (file.size > MAX_KB * 1024) {
      setError(`A imagem excede ${MAX_KB} KB.`);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUri = reader.result as string;
      upload(dataUri);
    };
    reader.readAsDataURL(file);
  };

  const upload = async (dataUri: string) => {
    setSaving(true);
    setSaved(false);
    setError(null);
    try {
      const res = await fetch("/api/painel/marca", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ logoData: dataUri }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        setError(j.error ?? "Erro ao salvar o logo.");
        return;
      }
      setLogoData(dataUri);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } finally {
      setSaving(false);
    }
  };

  const removeLogo = async () => {
    if (!confirm("Remover o logo? O espaço voltará a usar a inicial de texto."))
      return;
    setSaving(true);
    setError(null);
    try {
      await fetch("/api/painel/marca", { method: "DELETE" });
      setLogoData(null);
    } finally {
      setSaving(false);
    }
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files[0];
    if (file) processFile(file);
  };

  const onFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) processFile(file);
    e.target.value = "";
  };

  return (
    <PanelPage>
      <div className="mb-6 flex items-center gap-3">
        <Palette className={`h-6 w-6 ${space.accent.text}`} />
        <div>
          <h1 className="text-2xl font-bold text-white">Marca</h1>
          <p className="text-xs text-navy-100/50">
            Logo exibido no formulário de chamado e nos e-mails do espaço{" "}
            <strong>{space.name}</strong>.
          </p>
        </div>
      </div>

      <div className="max-w-lg space-y-6">
        {/* Preview */}
        <div className="overflow-hidden rounded-xl border border-white/10 bg-navy-900/50">
          <div className="border-b border-white/5 px-4 py-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-navy-100/40">
              Preview do cabeçalho
            </p>
          </div>
          <div
            className="flex items-center gap-3 px-5 py-5"
            style={{
              background: `linear-gradient(135deg, ${space.id === "myfamily" ? "#10b981" : space.id === "solar" ? "#06b6d4" : "#f97316"}, ${space.id === "myfamily" ? "#34d399" : space.id === "solar" ? "#22d3ee" : "#fb923c"})`,
            }}
          >
            {loading ? (
              <div className="flex h-10 w-10 items-center justify-center">
                <Loader2 className="h-5 w-5 animate-spin text-white/60" />
              </div>
            ) : logoData ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={logoData}
                alt={space.name}
                className="h-10 w-auto max-w-[160px] object-contain"
              />
            ) : (
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-black/15 text-lg font-bold text-white">
                {space.initial}
              </div>
            )}
            <div className="text-white">
              <p className="text-[11px] font-semibold uppercase tracking-widest opacity-80">
                Suporte & Chamados
              </p>
              <p className="text-lg font-bold leading-tight">{space.name}</p>
            </div>
          </div>
        </div>

        {/* Upload */}
        <div
          className={`relative cursor-pointer rounded-xl border-2 border-dashed transition-colors ${
            dragOver
              ? "border-emerald-400/60 bg-emerald-400/5"
              : "border-white/10 hover:border-white/20"
          }`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={onDrop}
          onClick={() => inputRef.current?.click()}
        >
          <input
            ref={inputRef}
            type="file"
            accept="image/png,image/jpeg,image/jpg,image/svg+xml,image/webp"
            onChange={onFileChange}
            className="hidden"
          />
          <div className="flex flex-col items-center py-10">
            {saving ? (
              <Loader2 className="mb-2 h-8 w-8 animate-spin text-navy-100/40" />
            ) : saved ? (
              <Check className="mb-2 h-8 w-8 text-emerald-400" />
            ) : (
              <Upload className="mb-2 h-8 w-8 text-navy-100/30" />
            )}
            <p className="text-sm font-medium text-navy-100/70">
              {saving
                ? "Enviando…"
                : saved
                  ? "Logo salvo!"
                  : "Arraste uma imagem ou clique para selecionar"}
            </p>
            <p className="mt-1 text-xs text-navy-100/30">
              PNG, JPG, SVG ou WebP · máx. {MAX_KB} KB
            </p>
          </div>
        </div>

        {error && <p className="text-sm text-red-400">{error}</p>}

        {/* Ações */}
        {logoData && !loading && (
          <button
            type="button"
            onClick={removeLogo}
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-lg border border-red-500/20 px-4 py-2 text-sm font-medium text-red-400 transition-colors hover:bg-red-500/10 disabled:opacity-50"
          >
            <Trash2 className="h-4 w-4" />
            Remover logo
          </button>
        )}

        {/* Info */}
        <div className="flex gap-2 rounded-lg border border-white/5 bg-white/[.02] p-3 text-xs text-navy-100/40">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <p>
            O logo é salvo no banco de dados e sobrevive a deploys. Sem logo, o
            formulário e os e-mails exibem a inicial do espaço como badge de
            texto.
          </p>
        </div>
      </div>
    </PanelPage>
  );
}
