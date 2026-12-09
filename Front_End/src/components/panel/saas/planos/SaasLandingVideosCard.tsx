"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@frontend/components/ui/Button";
import { Card, CardContent } from "@frontend/components/ui/Card";

const fieldCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";

interface Slot {
  slot: number;
  title: string;
  caption: string;
  videoUrl: string;
  published: boolean;
}

const EMPTY: Slot[] = [1, 2, 3].map((slot) => ({
  slot,
  title: "",
  caption: "",
  videoUrl: "",
  published: false,
}));

/**
 * Até 3 vídeos da landing do LegisPro. Não altera os vídeos do Flow
 * (Comercial > Website). Sem vídeo publicado, a landing esconde a seção.
 */
export function SaasLandingVideosCard() {
  const [slots, setSlots] = useState<Slot[]>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/painel/saas/ofertas/erp_juridico/videos");
      if (!res.ok) throw new Error("api");
      const body = (await res.json()) as { videos?: Slot[] };
      if (!Array.isArray(body.videos) || body.videos.length !== 3) {
        throw new Error("api");
      }
      setSlots(body.videos);
    } catch {
      setError("Não foi possível carregar os vídeos do LegisPro.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function patch(slot: number, next: Partial<Slot>) {
    setSaved(false);
    setSlots((current) =>
      current.map((item) => (item.slot === slot ? { ...item, ...next } : item)),
    );
  }

  async function save() {
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const res = await fetch("/api/painel/saas/ofertas/erp_juridico/videos", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ videos: slots }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: unknown;
        } | null;
        throw new Error(
          typeof body?.error === "string"
            ? body.error
            : "Não foi possível salvar.",
        );
      }
      const body = (await res.json()) as { videos?: Slot[] };
      if (Array.isArray(body.videos)) setSlots(body.videos);
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível salvar.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardContent className="space-y-4 p-5">
        <div>
          <h2 className="text-base font-semibold text-white">
            Vídeos da landing do LegisPro
          </h2>
          <p className="mt-1 text-sm text-navy-100/70">
            Até 3 vídeos. A página só mostra os que estiverem publicados. Sem
            vídeo, a seção não aparece. Isso não altera os vídeos do Flow.
          </p>
        </div>
        {loading ? (
          <p className="text-sm text-navy-100/70">Carregando vídeos…</p>
        ) : (
          <ul className="space-y-4">
            {slots.map((slot) => (
              <li
                key={slot.slot}
                className="space-y-2 rounded-xl border border-white/10 p-3"
              >
                <p className="text-xs font-medium text-navy-100/60">
                  Vídeo {slot.slot}
                </p>
                <input
                  className={fieldCls}
                  maxLength={120}
                  placeholder="Título"
                  aria-label={`Título do vídeo ${slot.slot}`}
                  value={slot.title}
                  onChange={(event) =>
                    patch(slot.slot, { title: event.target.value })
                  }
                />
                <input
                  className={fieldCls}
                  maxLength={240}
                  placeholder="Legenda"
                  aria-label={`Legenda do vídeo ${slot.slot}`}
                  value={slot.caption}
                  onChange={(event) =>
                    patch(slot.slot, { caption: event.target.value })
                  }
                />
                <input
                  className={fieldCls}
                  maxLength={500}
                  placeholder="https://www.youtube.com/..."
                  aria-label={`URL do vídeo ${slot.slot}`}
                  value={slot.videoUrl}
                  onChange={(event) =>
                    patch(slot.slot, { videoUrl: event.target.value })
                  }
                />
                <label className="flex items-center gap-2 text-sm text-white">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-orange-400"
                    checked={slot.published}
                    onChange={(event) =>
                      patch(slot.slot, { published: event.target.checked })
                    }
                  />
                  Publicado na landing
                </label>
              </li>
            ))}
          </ul>
        )}
        {error ? (
          <p role="alert" className="text-sm text-orange-200">
            {error}
          </p>
        ) : null}
        {saved ? (
          <p role="status" className="text-sm text-emerald-300">
            Vídeos salvos. A landing mostra só os publicados.
          </p>
        ) : null}
        <Button type="button" disabled={loading || saving} onClick={save}>
          {saving ? "Salvando…" : "Salvar vídeos"}
        </Button>
      </CardContent>
    </Card>
  );
}
