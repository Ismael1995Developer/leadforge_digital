"use client";

import { useState } from "react";
import { Loader2, Trash2, Sparkles, PenLine } from "lucide-react";
import { Modal } from "@frontend/components/panel/Modal";
import { FUNNEL_STAGES } from "@backend/lib/campanhas/constants";
import {
  NETWORKS,
  POST_TYPES,
  STATUS_OPTIONS,
} from "@backend/lib/calendario-editorial/types";
import type {
  ContentItemType,
  ContentPostDTO,
  ContentPostMediaDTO,
  ContentPostStatus,
  SocialPublicationChannelValue,
} from "@backend/lib/calendario-editorial/types";
import { PostMediaManager } from "./PostMediaManager";
import { PostizChannelHint } from "./PostizChannelHint";
import { PendingMediaPicker } from "./PendingMediaPicker";

interface PostFormModalProps {
  clientId: string;
  /** yyyy-mm-dd — dia selecionado no grid (fixo, não editável aqui). */
  date: string;
  /** Presente = editando um item existente; ausente = criando novo. */
  existing?: ContentPostDTO | null;
  /** Prefill da descrição (ex.: nome da data comemorativa clicada). */
  defaultDescription?: string;
  onClose: () => void;
  onSaved: (post: ContentPostDTO) => void;
  onDeleted?: (id: string) => void;
  /** Chamado a cada upload/remoção de mídia — não fecha o modal. */
  onMediaChange?: (postId: string, media: ContentPostMediaDTO[]) => void;
}

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:outline-none focus:ring-1 focus:border-cyan-400/60 focus:ring-cyan-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

export function PostFormModal({
  clientId,
  date,
  existing,
  defaultDescription,
  onClose,
  onSaved,
  onDeleted,
  onMediaChange,
}: PostFormModalProps) {
  const [type, setType] = useState<ContentItemType>(existing?.type ?? "POST");
  const [network, setNetwork] = useState(existing?.network ?? "");
  const [description, setDescription] = useState(
    existing?.description ?? defaultDescription ?? "",
  );
  const [funnel, setFunnel] = useState(existing?.funnel ?? "");
  const [postType, setPostType] = useState(existing?.postType ?? "");
  const [media, setMedia] = useState<ContentPostMediaDTO[]>(
    existing?.media ?? [],
  );
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [status, setStatus] = useState<ContentPostStatus>(
    existing?.status ?? "RASCUNHO",
  );
  const [channels, setChannels] = useState<SocialPublicationChannelValue[]>(
    existing?.channels ?? [],
  );
  const [scheduledTime, setScheduledTime] = useState(() => {
    if (existing?.scheduledAt) {
      const d = new Date(existing.scheduledAt);
      return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    }
    return "09:00";
  });
  const toggleChannel = (channel: SocialPublicationChannelValue) => {
    setChannels((prev) =>
      prev.includes(channel)
        ? prev.filter((c) => c !== channel)
        : [...prev, channel],
    );
  };
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Geração de texto: manual (padrão) ou por IA. Ver lib/calendario-editorial/ai.
  const [descMode, setDescMode] = useState<"manual" | "ia">("manual");
  const [briefing, setBriefing] = useState("");
  const [generating, setGenerating] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const handleGenerate = async () => {
    setAiError(null);
    if (!network) {
      setAiError("Selecione a rede social antes de gerar.");
      return;
    }
    if (briefing.trim().length < 3) {
      setAiError("Descreva o que o post precisa comunicar.");
      return;
    }
    setGenerating(true);
    try {
      const res = await fetch(
        `/api/painel/clientes/${clientId}/calendario/gerar-texto`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            network,
            postType: postType || undefined,
            funnel: funnel || undefined,
            briefing,
          }),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.error || "Não foi possível gerar o texto.");
      }
      const hashtags: string[] = json.hashtags ?? [];
      const caption: string = json.caption ?? "";
      setDescription(
        hashtags.length ? `${caption}\n\n${hashtags.join(" ")}` : caption,
      );
    } catch (err) {
      setAiError(err instanceof Error ? err.message : "Erro ao gerar o texto.");
    } finally {
      setGenerating(false);
    }
  };

  const dateLabel = new Date(`${date}T00:00:00`).toLocaleDateString("pt-BR", {
    weekday: "long",
    day: "2-digit",
    month: "long",
    year: "numeric",
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (type === "POST" && !network) {
      setError("Selecione a rede social.");
      return;
    }

    const payload = {
      date,
      type,
      network: type === "POST" ? network : undefined,
      description: description || undefined,
      funnel: type === "POST" ? funnel || undefined : undefined,
      postType: type === "POST" ? postType || undefined : undefined,
      status,
      channels: type === "POST" ? channels : [],
      scheduledAt:
        type === "POST" && channels.length > 0
          ? new Date(`${date}T${scheduledTime}:00`).toISOString()
          : undefined,
    };

    setSaving(true);
    try {
      const url = existing
        ? `/api/painel/clientes/${clientId}/calendario/${existing.id}`
        : `/api/painel/clientes/${clientId}/calendario`;
      const res = await fetch(url, {
        method: existing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.error || "Não foi possível salvar.");
      }

      let post: ContentPostDTO = json.post;

      // Item recém-criado com mídia selecionada antes de existir um ID —
      // envia agora, uma de cada vez, e anexa ao post retornado.
      if (!existing && pendingFiles.length > 0) {
        const uploaded: ContentPostMediaDTO[] = [];
        for (const file of pendingFiles) {
          const form = new FormData();
          form.append("file", file);
          const mRes = await fetch(
            `/api/painel/clientes/${clientId}/calendario/${post.id}/midia`,
            { method: "POST", body: form },
          );
          const mJson = await mRes.json().catch(() => ({}));
          if (mRes.ok) uploaded.push(mJson.media);
        }
        post = { ...post, media: uploaded };
      }

      onSaved(post);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao salvar.");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!existing) return;
    setDeleting(true);
    try {
      const res = await fetch(
        `/api/painel/clientes/${clientId}/calendario/${existing.id}`,
        {
          method: "DELETE",
        },
      );
      if (res.ok) onDeleted?.(existing.id);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Modal title={existing ? "Editar item" : "Novo item"} onClose={onClose}>
      <p className="mb-4 text-sm capitalize text-navy-100/60">{dateLabel}</p>

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setType("POST")}
            className={`flex-1 rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
              type === "POST"
                ? "border-cyan-400/60 bg-cyan-400/10 text-cyan-200"
                : "border-white/10 text-navy-100/60 hover:bg-white/5"
            }`}
          >
            Post
          </button>
          <button
            type="button"
            onClick={() => setType("REUNIAO")}
            className={`flex-1 rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
              type === "REUNIAO"
                ? "border-amber-400/60 bg-amber-400/10 text-amber-200"
                : "border-white/10 text-navy-100/60 hover:bg-white/5"
            }`}
          >
            Reunião
          </button>
        </div>

        {type === "POST" && (
          <>
            <div>
              <label className={labelCls} htmlFor="cal-network">
                Rede social *
              </label>
              <select
                id="cal-network"
                value={network}
                onChange={(e) => setNetwork(e.target.value)}
                className={inputCls}
              >
                <option value="">Selecione...</option>
                {NETWORKS.map((n) => (
                  <option key={n.value} value={n.value}>
                    {n.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={labelCls} htmlFor="cal-funnel">
                  Funil
                </label>
                <select
                  id="cal-funnel"
                  value={funnel}
                  onChange={(e) => setFunnel(e.target.value)}
                  className={inputCls}
                >
                  <option value="">Sem funil</option>
                  {FUNNEL_STAGES.map((f) => (
                    <option key={f.value} value={f.value}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls} htmlFor="cal-postType">
                  Tipo de peça
                </label>
                <input
                  id="cal-postType"
                  list="cal-post-types"
                  value={postType}
                  onChange={(e) => setPostType(e.target.value)}
                  placeholder="Reels, Carrossel..."
                  className={inputCls}
                />
                <datalist id="cal-post-types">
                  {POST_TYPES.map((t) => (
                    <option key={t} value={t} />
                  ))}
                </datalist>
              </div>
            </div>

            <div className="rounded-lg border border-white/10 bg-white/5 p-3">
              <p className={`${labelCls} mb-2`}>
                Publicação automática (Facebook/Instagram)
              </p>
              <div className="flex gap-4">
                <label className="flex items-center gap-2 text-sm text-navy-100/70">
                  <input
                    type="checkbox"
                    checked={channels.includes("FACEBOOK")}
                    onChange={() => toggleChannel("FACEBOOK")}
                    className="h-4 w-4 accent-cyan-500"
                  />
                  Facebook
                </label>
                <label className="flex items-center gap-2 text-sm text-navy-100/70">
                  <input
                    type="checkbox"
                    checked={channels.includes("INSTAGRAM")}
                    onChange={() => toggleChannel("INSTAGRAM")}
                    className="h-4 w-4 accent-cyan-500"
                  />
                  Instagram
                </label>
              </div>
              {channels.length > 0 && (
                <div className="mt-3">
                  <label className={labelCls} htmlFor="cal-scheduled-time">
                    Horário da publicação
                  </label>
                  <input
                    id="cal-scheduled-time"
                    type="time"
                    value={scheduledTime}
                    onChange={(e) => setScheduledTime(e.target.value)}
                    className={inputCls}
                  />
                  <p className="mt-1 text-xs text-navy-100/40">
                    O post precisa estar Aprovado para entrar na fila de
                    publicação — acompanhe o status na aba Publicações.
                  </p>
                </div>
              )}
              {channels.length > 0 && (
                <PostizChannelHint clientId={clientId} channels={channels} />
              )}
            </div>
          </>
        )}

        <div>
          <div className="mb-1 flex items-center justify-between gap-2">
            <label className={labelCls + " mb-0"} htmlFor="cal-description">
              {type === "POST" ? "Descrição" : "Pauta da reunião"}
            </label>
            {type === "POST" && (
              <div className="flex overflow-hidden rounded-lg border border-white/10">
                <button
                  type="button"
                  onClick={() => setDescMode("manual")}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium transition-colors ${
                    descMode === "manual"
                      ? "bg-white/10 text-white"
                      : "text-navy-100/50 hover:text-white"
                  }`}
                >
                  <PenLine className="h-3 w-3" />
                  Manual
                </button>
                <button
                  type="button"
                  onClick={() => setDescMode("ia")}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium transition-colors ${
                    descMode === "ia"
                      ? "bg-cyan-400/15 text-cyan-200"
                      : "text-navy-100/50 hover:text-white"
                  }`}
                >
                  <Sparkles className="h-3 w-3" />
                  Gerar com IA
                </button>
              </div>
            )}
          </div>

          {type === "POST" && descMode === "ia" && (
            <div className="mb-2 rounded-lg border border-cyan-500/20 bg-cyan-500/5 p-3">
              <label className={labelCls} htmlFor="cal-briefing">
                Briefing — o que o post precisa comunicar
              </label>
              <textarea
                id="cal-briefing"
                value={briefing}
                onChange={(e) => setBriefing(e.target.value)}
                rows={2}
                className={`${inputCls} resize-none`}
                placeholder="Ex.: promoção de inverno com 20% off em cortes, agendar pelo WhatsApp..."
              />
              <button
                type="button"
                onClick={handleGenerate}
                disabled={generating}
                className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-cyan-500/90 px-3 py-1.5 text-sm font-semibold text-navy-950 transition-colors hover:bg-cyan-400 disabled:opacity-50"
              >
                {generating ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                {generating ? "Gerando..." : "Gerar texto"}
              </button>
              {aiError && (
                <p className="mt-2 text-xs text-red-400">{aiError}</p>
              )}
              <p className="mt-2 text-xs text-navy-100/40">
                O texto gerado aparece abaixo e pode ser editado antes de
                salvar.
              </p>
            </div>
          )}

          <textarea
            id="cal-description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={type === "POST" && descMode === "ia" ? 5 : 3}
            className={`${inputCls} resize-none`}
            placeholder={
              type === "POST"
                ? "Do que se trata o post..."
                : "Assunto da reunião..."
            }
          />
        </div>

        <div>
          <label className={labelCls} htmlFor="cal-status">
            Status
          </label>
          <select
            id="cal-status"
            value={status}
            onChange={(e) => setStatus(e.target.value as ContentPostStatus)}
            className={inputCls}
          >
            {STATUS_OPTIONS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </div>

        {type === "POST" &&
          (existing ? (
            <PostMediaManager
              clientId={clientId}
              postId={existing.id}
              media={media}
              onChange={(next) => {
                setMedia(next);
                onMediaChange?.(existing.id, next);
              }}
            />
          ) : (
            <PendingMediaPicker
              files={pendingFiles}
              onChange={setPendingFiles}
              disabled={saving}
            />
          ))}

        {error && (
          <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">
            {error}
          </p>
        )}

        <div className="flex items-center justify-between pt-2">
          {existing ? (
            <button
              type="button"
              onClick={handleDelete}
              disabled={deleting}
              className="inline-flex items-center gap-2 rounded-lg border border-red-500/30 px-3 py-2 text-sm font-medium text-red-300 transition-colors hover:bg-red-500/10 disabled:opacity-50"
            >
              <Trash2 className="h-4 w-4" />
              {deleting ? "Excluindo..." : "Excluir"}
            </button>
          ) : (
            <span />
          )}
          <div className="flex gap-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg px-4 py-2 text-sm font-medium text-navy-100/60 hover:text-white"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-lg bg-cyan-500 px-5 py-2 text-sm font-semibold text-navy-950 transition-colors hover:bg-cyan-400 disabled:opacity-50"
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              {saving ? "Salvando..." : "Salvar"}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
