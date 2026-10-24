"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { NETWORKS } from "@backend/lib/calendario-editorial/types";
import {
  FORMAT_OPTIONS,
  PLAN_ITEM_STATUS_OPTIONS,
  PILLAR_PRESETS,
} from "@backend/lib/planejamento-editorial/types";
import type {
  EditorialPlanItemDraft,
  EditorialPlanItemFormat,
  ReelScene,
  StoryFrame,
} from "@backend/lib/planejamento-editorial/types";
import { inputCls, labelCls } from "./formClasses";

interface PreviewItemEditorProps {
  /** `null` = criando um novo item manualmente. */
  item: EditorialPlanItemDraft | null;
  onSave: (item: EditorialPlanItemDraft) => void;
  onClose: () => void;
}

function emptyItem(): EditorialPlanItemDraft {
  return {
    date: new Date().toISOString().slice(0, 10),
    format: "POST_FEED",
    channel: "INSTAGRAM",
    pillar: PILLAR_PRESETS[0] ?? "Educativo",
    title: "",
    hashtags: [],
    isContracted: true,
    status: "RASCUNHO",
    manuallyAdded: true,
    position: 0,
  };
}

/** Converte a lista de cenas/telas para/de texto (uma linha por item) — edição manual simplificada. */
function scenesToText(scenes: ReelScene[] | undefined): string {
  return (scenes ?? []).map((s) => s.description).join("\n");
}
function textToScenes(text: string): ReelScene[] {
  return text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((description, order) => ({ order, description }));
}
function framesToText(frames: StoryFrame[] | undefined): string {
  return (frames ?? []).map((f) => f.content).join("\n");
}
function textToFrames(text: string): StoryFrame[] {
  return text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((content, i) => ({ frame: i + 1, content }));
}

export function PreviewItemEditor({
  item,
  onSave,
  onClose,
}: PreviewItemEditorProps) {
  const [draft, setDraft] = useState<EditorialPlanItemDraft>(
    item ?? emptyItem(),
  );
  const [hashtagsText, setHashtagsText] = useState(
    (item?.hashtags ?? []).join(", "),
  );
  const [scenesText, setScenesText] = useState(scenesToText(item?.reelScenes));
  const [framesText, setFramesText] = useState(framesToText(item?.storyFrames));

  useEffect(() => {
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = "";
    };
  }, []);

  const set = (patch: Partial<EditorialPlanItemDraft>) =>
    setDraft((prev) => ({ ...prev, ...patch }));

  const save = () => {
    if (!draft.title.trim() || !draft.date) return;
    onSave({
      ...draft,
      hashtags: hashtagsText
        .split(",")
        .map((h) => h.trim())
        .filter(Boolean),
      reelScenes:
        draft.format === "REELS" ? textToScenes(scenesText) : undefined,
      storyFrames:
        draft.format === "STORY" ? textToFrames(framesText) : undefined,
      storyFrameCount:
        draft.format === "STORY"
          ? textToFrames(framesText).length || undefined
          : undefined,
    });
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-black/70 p-4 backdrop-blur-sm sm:p-8"
      onClick={onClose}
    >
      <div
        className="my-auto w-full max-w-2xl rounded-2xl border border-white/10 bg-navy-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
          <h3 className="text-base font-bold text-white">
            {item ? "Editar conteúdo" : "Adicionar conteúdo"}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="rounded-lg p-1 text-navy-100/50 hover:bg-white/5 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="max-h-[70vh] space-y-4 overflow-y-auto p-6">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div>
              <label className={labelCls}>Data</label>
              <input
                type="date"
                value={draft.date}
                onChange={(e) => set({ date: e.target.value })}
                className={inputCls}
              />
            </div>
            <div>
              <label className={labelCls}>Horário</label>
              <input
                type="time"
                value={draft.time ?? ""}
                onChange={(e) => set({ time: e.target.value || undefined })}
                className={inputCls}
              />
            </div>
            <div>
              <label className={labelCls}>Formato</label>
              <select
                value={draft.format}
                onChange={(e) =>
                  set({ format: e.target.value as EditorialPlanItemFormat })
                }
                className={inputCls}
              >
                {FORMAT_OPTIONS.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls}>Canal</label>
              <select
                value={draft.channel}
                onChange={(e) => set({ channel: e.target.value })}
                className={inputCls}
              >
                {NETWORKS.filter((n) => n.value !== "EMAIL").map((n) => (
                  <option key={n.value} value={n.value}>
                    {n.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>Pilar</label>
              <input
                value={draft.pillar}
                onChange={(e) => set({ pillar: e.target.value })}
                list="pillar-presets"
                className={inputCls}
              />
              <datalist id="pillar-presets">
                {PILLAR_PRESETS.map((p) => (
                  <option key={p} value={p} />
                ))}
              </datalist>
            </div>
            <div>
              <label className={labelCls}>Status</label>
              <select
                value={draft.status}
                onChange={(e) =>
                  set({
                    status: e.target.value as EditorialPlanItemDraft["status"],
                  })
                }
                className={inputCls}
              >
                {PLAN_ITEM_STATUS_OPTIONS.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className={labelCls}>Título/tema</label>
            <input
              value={draft.title}
              onChange={(e) => set({ title: e.target.value })}
              className={inputCls}
            />
          </div>

          <div>
            <label className={labelCls}>Resumo do conteúdo</label>
            <textarea
              value={draft.summary ?? ""}
              onChange={(e) => set({ summary: e.target.value })}
              rows={2}
              className={`${inputCls} resize-none`}
            />
          </div>

          <div>
            <label className={labelCls}>Ideia de legenda</label>
            <textarea
              value={draft.captionIdea ?? ""}
              onChange={(e) => set({ captionIdea: e.target.value })}
              rows={2}
              className={`${inputCls} resize-none`}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className={labelCls}>Chamada para ação</label>
              <input
                value={draft.cta ?? ""}
                onChange={(e) => set({ cta: e.target.value })}
                className={inputCls}
              />
            </div>
            <div>
              <label className={labelCls}>
                Hashtags (separadas por vírgula)
              </label>
              <input
                value={hashtagsText}
                onChange={(e) => setHashtagsText(e.target.value)}
                className={inputCls}
              />
            </div>
          </div>

          <div>
            <label className={labelCls}>Direcionamento visual</label>
            <textarea
              value={draft.visualDirection ?? ""}
              onChange={(e) => set({ visualDirection: e.target.value })}
              rows={2}
              className={`${inputCls} resize-none`}
            />
          </div>

          {draft.format === "REELS" && (
            <div className="space-y-3 rounded-lg border border-pink-400/20 bg-pink-400/5 p-3">
              <p className="text-xs font-semibold text-pink-200">
                Roteiro do Reel
              </p>
              <div>
                <label className={labelCls}>Gancho inicial</label>
                <input
                  value={draft.reelHook ?? ""}
                  onChange={(e) => set({ reelHook: e.target.value })}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Cenas (uma por linha)</label>
                <textarea
                  value={scenesText}
                  onChange={(e) => setScenesText(e.target.value)}
                  rows={3}
                  className={`${inputCls} resize-none`}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={labelCls}>Duração estimada (s)</label>
                  <input
                    type="number"
                    min={0}
                    value={draft.reelDurationSeconds ?? ""}
                    onChange={(e) =>
                      set({
                        reelDurationSeconds:
                          Number(e.target.value) || undefined,
                      })
                    }
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>CTA do Reel</label>
                  <input
                    value={draft.reelCta ?? ""}
                    onChange={(e) => set({ reelCta: e.target.value })}
                    className={inputCls}
                  />
                </div>
              </div>
            </div>
          )}

          {draft.format === "STORY" && (
            <div className="space-y-3 rounded-lg border border-amber-400/20 bg-amber-400/5 p-3">
              <p className="text-xs font-semibold text-amber-200">
                Sequência de Stories
              </p>
              <div>
                <label className={labelCls}>Telas (uma por linha)</label>
                <textarea
                  value={framesText}
                  onChange={(e) => setFramesText(e.target.value)}
                  rows={3}
                  className={`${inputCls} resize-none`}
                />
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className={labelCls}>Observações para designer</label>
              <textarea
                value={draft.designerNotes ?? ""}
                onChange={(e) => set({ designerNotes: e.target.value })}
                rows={2}
                className={`${inputCls} resize-none`}
              />
            </div>
            <div>
              <label className={labelCls}>Observações para social media</label>
              <textarea
                value={draft.socialMediaNotes ?? ""}
                onChange={(e) => set({ socialMediaNotes: e.target.value })}
                rows={2}
                className={`${inputCls} resize-none`}
              />
            </div>
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-sm text-white">
            <input
              type="checkbox"
              checked={draft.isContracted}
              onChange={(e) => set({ isContracted: e.target.checked })}
              className="h-4 w-4 accent-emerald-500"
            />
            Conta dentro da quantidade contratada
          </label>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-white/10 px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-white/10 px-4 py-2 text-sm text-navy-100/70 hover:bg-white/5 hover:text-white"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={save}
            disabled={!draft.title.trim()}
            className="rounded-lg bg-gradient-to-br from-emerald-500 to-emerald-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            Salvar
          </button>
        </div>
      </div>
    </div>
  );
}
