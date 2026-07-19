"use client";

import { useEffect, useState, useCallback } from "react";
import {
  Loader2,
  Send,
  CheckCircle2,
  AlertTriangle,
  CalendarDays,
  Images,
} from "lucide-react";
import {
  NETWORK_LABELS,
  type ContentPostDTO,
} from "@/lib/calendario-editorial/types";

function networkLabel(network: string | null): string {
  if (!network) return "Sem rede";
  return NETWORK_LABELS[network] ?? network;
}

function dateLabel(iso: string): string {
  return new Date(`${iso}T00:00:00`).toLocaleDateString("pt-BR");
}

function PostRow({
  post,
  action,
}: {
  post: ContentPostDTO;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-white/10 bg-white/5 p-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 flex-1">
        <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-navy-100/50">
          <span className="inline-flex items-center gap-1 rounded-full bg-white/5 px-2 py-0.5 font-medium text-cyan-300">
            {networkLabel(post.network)}
          </span>
          <span className="inline-flex items-center gap-1">
            <CalendarDays className="h-3.5 w-3.5" />
            {dateLabel(post.date)}
          </span>
          {post.postType && <span>· {post.postType}</span>}
          {post.media.length > 0 && (
            <span className="inline-flex items-center gap-1">
              <Images className="h-3.5 w-3.5" />
              {post.media.length}
            </span>
          )}
        </div>
        <p className="line-clamp-2 whitespace-pre-wrap text-sm text-white">
          {post.description || (
            <span className="text-navy-100/30">Sem legenda</span>
          )}
        </p>
        {post.publishedAt && (
          <p className="mt-1 text-xs text-emerald-300/80">
            Publicado em {new Date(post.publishedAt).toLocaleString("pt-BR")}
            {post.externalId ? ` · ID ${post.externalId}` : ""}
          </p>
        )}
        {post.publishError && (
          <p className="mt-1 inline-flex items-center gap-1 text-xs text-red-400">
            <AlertTriangle className="h-3.5 w-3.5" />
            {post.publishError}
          </p>
        )}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function PublicacoesTab({ clientId }: { clientId: string }) {
  const [prontos, setProntos] = useState<ContentPostDTO[]>([]);
  const [publicados, setPublicados] = useState<ContentPostDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [publishing, setPublishing] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: "ok" | "warn";
    message: string;
  } | null>(null);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/painel/clientes/${clientId}/publicacoes`);
      if (res.ok) {
        const json = await res.json();
        setProntos(json.prontos ?? []);
        setPublicados(json.publicados ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [clientId]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const publish = async (postId: string) => {
    setPublishing(postId);
    setFeedback(null);
    try {
      const res = await fetch(
        `/api/painel/clientes/${clientId}/calendario/${postId}/publicar`,
        { method: "POST" },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({
          type: "warn",
          message: json.error || "Não foi possível publicar.",
        });
        return;
      }
      if ((json.triggered ?? 0) > 0) {
        setFeedback({
          type: "ok",
          message:
            "Enviado para publicação. O status muda para Publicado quando o N8N confirmar.",
        });
      } else {
        setFeedback({
          type: "warn",
          message:
            "Nenhuma automação de publicação configurada no N8N ainda (categoria post-publish).",
        });
      }
      fetchData();
    } finally {
      setPublishing(null);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center gap-2 p-8 text-sm text-navy-100/40">
        <Loader2 className="h-4 w-4 animate-spin" />
        Carregando publicações...
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {feedback && (
        <div
          className={`flex items-start gap-2 rounded-xl border p-3 text-sm ${
            feedback.type === "ok"
              ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-200"
              : "border-amber-500/25 bg-amber-500/10 text-amber-200"
          }`}
        >
          {feedback.type === "ok" ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          ) : (
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          )}
          {feedback.message}
        </div>
      )}

      <section>
        <h2 className="mb-3 text-sm font-semibold text-white">
          Prontos para publicar{" "}
          <span className="text-navy-100/40">({prontos.length})</span>
        </h2>
        {prontos.length === 0 ? (
          <p className="rounded-xl border border-dashed border-white/10 p-6 text-center text-sm text-navy-100/40">
            Nenhum post aprovado aguardando publicação. Aprove um post no
            Calendário Editorial para ele aparecer aqui.
          </p>
        ) : (
          <div className="space-y-3">
            {prontos.map((post) => (
              <PostRow
                key={post.id}
                post={post}
                action={
                  <button
                    type="button"
                    onClick={() => publish(post.id)}
                    disabled={publishing === post.id}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500/90 px-3 py-1.5 text-sm font-semibold text-navy-950 transition-colors hover:bg-cyan-400 disabled:opacity-50"
                  >
                    {publishing === post.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Send className="h-3.5 w-3.5" />
                    )}
                    Publicar
                  </button>
                }
              />
            ))}
          </div>
        )}
      </section>

      <section>
        <h2 className="mb-3 text-sm font-semibold text-white">
          Publicados{" "}
          <span className="text-navy-100/40">({publicados.length})</span>
        </h2>
        {publicados.length === 0 ? (
          <p className="rounded-xl border border-dashed border-white/10 p-6 text-center text-sm text-navy-100/40">
            Ainda não há publicações confirmadas.
          </p>
        ) : (
          <div className="space-y-3">
            {publicados.map((post) => (
              <PostRow key={post.id} post={post} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
