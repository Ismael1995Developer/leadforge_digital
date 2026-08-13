"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import {
  ArrowUp,
  ArrowDown,
  Eye,
  EyeOff,
  Loader2,
  Trash2,
  Upload,
} from "lucide-react";
import type { ClientLogoDTO } from "@/lib/clientLogos/types";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";

/**
 * Logos de clientes da faixa de credibilidade em <ProvaSocial /> (LP
 * /crm-whatsapp-ia) — enquanto nenhum estiver ativo, o site mostra o
 * placeholder "{{PREENCHER: logos de clientes}}" em vez de inventar um.
 */
export function ClientLogosSettings() {
  const [logos, setLogos] = useState<ClientLogoDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [nome, setNome] = useState("");
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/painel/logos-clientes");
      const json = await res.json().catch(() => ({}));
      setLogos(json.logos ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const file = fileInputRef.current?.files?.[0];
    if (!file) {
      setError("Selecione uma imagem.");
      return;
    }
    if (!nome.trim()) {
      setError("Informe o nome do cliente.");
      return;
    }
    setUploading(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("nome", nome.trim());
      form.append("file", file);
      const res = await fetch("/api/painel/logos-clientes", {
        method: "POST",
        body: form,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Erro ao enviar logo");
      setNome("");
      if (fileInputRef.current) fileInputRef.current.value = "";
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao enviar logo");
    } finally {
      setUploading(false);
    }
  }

  async function toggleActive(logo: ClientLogoDTO) {
    await fetch(`/api/painel/logos-clientes/${logo.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ active: !logo.active }),
    });
    load();
  }

  async function remove(logo: ClientLogoDTO) {
    if (!window.confirm(`Excluir o logo de "${logo.nome}"?`)) return;
    await fetch(`/api/painel/logos-clientes/${logo.id}`, { method: "DELETE" });
    load();
  }

  async function move(logo: ClientLogoDTO, dir: -1 | 1) {
    const sorted = [...logos].sort((a, b) => a.sortOrder - b.sortOrder);
    const idx = sorted.findIndex((l) => l.id === logo.id);
    const swapIdx = idx + dir;
    if (swapIdx < 0 || swapIdx >= sorted.length) return;
    const reordered = [...sorted];
    [reordered[idx], reordered[swapIdx]] = [reordered[swapIdx], reordered[idx]];
    await fetch("/api/painel/logos-clientes/reordenar", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: reordered.map((l) => l.id) }),
    });
    load();
  }

  return (
    <div className="space-y-3 border-t border-white/10 pt-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-navy-100/50">
        Logos de clientes (faixa de credibilidade)
      </p>
      <p className="text-[11px] text-navy-100/40">
        Enquanto nenhum logo estiver ativo, o site mostra um placeholder em vez
        de inventar um cliente.
      </p>

      {loading ? (
        <p className="text-sm text-navy-100/40">Carregando...</p>
      ) : (
        logos.length > 0 && (
          <div className="space-y-2">
            {[...logos]
              .sort((a, b) => a.sortOrder - b.sortOrder)
              .map((logo, idx) => (
                <div
                  key={logo.id}
                  className="flex items-center gap-3 rounded-lg border border-white/10 bg-navy-950/40 p-2.5"
                >
                  <div className="relative h-10 w-20 flex-shrink-0 overflow-hidden rounded bg-white/90">
                    <Image
                      src={logo.logoUrl}
                      alt={logo.nome}
                      fill
                      sizes="80px"
                      className="object-contain p-1"
                    />
                  </div>
                  <span className="flex-1 truncate text-sm text-white">
                    {logo.nome}
                  </span>
                  {!logo.active && (
                    <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] text-navy-100/50">
                      Inativo
                    </span>
                  )}
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      title="Mover para cima"
                      onClick={() => move(logo, -1)}
                      disabled={idx === 0}
                      className="rounded-lg p-1.5 text-navy-100/50 hover:bg-white/10 disabled:opacity-20"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      title="Mover para baixo"
                      onClick={() => move(logo, 1)}
                      disabled={idx === logos.length - 1}
                      className="rounded-lg p-1.5 text-navy-100/50 hover:bg-white/10 disabled:opacity-20"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      title={logo.active ? "Desativar" : "Ativar"}
                      onClick={() => toggleActive(logo)}
                      className="rounded-lg p-1.5 text-navy-100/50 hover:bg-white/10"
                    >
                      {logo.active ? (
                        <Eye className="h-3.5 w-3.5" />
                      ) : (
                        <EyeOff className="h-3.5 w-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      title="Excluir"
                      onClick={() => remove(logo)}
                      className="rounded-lg p-1.5 text-red-400/70 hover:bg-red-500/10 hover:text-red-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
          </div>
        )
      )}

      <form
        onSubmit={submit}
        className="flex flex-col gap-2 rounded-lg border border-dashed border-white/15 p-3 sm:flex-row sm:items-center"
      >
        <input
          className={`${inputCls} sm:max-w-[220px]`}
          placeholder="Nome do cliente"
          value={nome}
          onChange={(e) => setNome(e.target.value)}
          maxLength={120}
        />
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/svg+xml"
          className="flex-1 text-xs text-navy-100/60 file:mr-3 file:rounded-lg file:border-0 file:bg-white/10 file:px-3 file:py-1.5 file:text-xs file:text-white hover:file:bg-white/20"
        />
        <button
          type="submit"
          disabled={uploading}
          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-50"
        >
          {uploading ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Upload className="h-4 w-4" />
          )}
          Adicionar
        </button>
      </form>
      {error && <p className="text-xs text-red-400">{error}</p>}
    </div>
  );
}
