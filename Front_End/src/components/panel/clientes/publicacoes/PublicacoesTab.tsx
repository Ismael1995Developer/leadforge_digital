"use client";

/**
 * Central operacional de publicações do cliente.
 *
 * Duas coisas que a tela precisa deixar óbvias: qual motor vai executar
 * (Postiz ou o legado N8N/Meta) e o que está travando quando algo não sai. O
 * cálculo desse estado vem de `postiz-ui-status.ts`, compartilhado com a aba
 * Integrações, pra as duas telas nunca discordarem.
 *
 * O fetch dos jobs mora AQUI, no pai, e não em cada card: é a mesma
 * quantidade de requisições que antes (uma por post), mas agora o resumo da
 * fila sai de graça dos dados já carregados — sem endpoint novo e sem
 * contador mockado.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  ExternalLink,
  Images,
  Loader2,
  RotateCcw,
  Search,
  Send,
  Settings2,
} from "lucide-react";
import {
  NETWORK_LABELS,
  type ContentPostDTO,
} from "@backend/lib/calendario-editorial/types";
import {
  humanJobError,
  resolveJobDisplayStatus,
  resolvePostizStatus,
  type PostizStatusTone,
  type PostizUiStatus,
} from "@backend/lib/social-publications/postiz-ui-status";

function networkLabel(network: string | null): string {
  if (!network) return "Sem rede";
  return NETWORK_LABELS[network] ?? network;
}

function dateLabel(iso: string): string {
  return new Date(`${iso}T00:00:00`).toLocaleDateString("pt-BR");
}

interface SocialJobDTO {
  id: string;
  channel: "FACEBOOK" | "INSTAGRAM";
  status: "AGENDADO" | "PROCESSANDO" | "PUBLICADO" | "FALHA";
  scheduledAt: string;
  attempts: number;
  maxAttempts: number;
  externalId: string | null;
  permalinkUrl: string | null;
  publishedAt: string | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  lastRetryable: boolean | null;
}

interface PostizDTO {
  provider: "LEGACY" | "POSTIZ";
  configured: boolean;
  enabled: boolean;
  groupName: string | null;
  entitlement: "ACTIVE" | "INACTIVE";
  globalConfigured: boolean;
  available: boolean;
  channels: {
    externalIntegrationId: string;
    network: "FACEBOOK" | "INSTAGRAM" | "UNSUPPORTED";
    displayName: string;
    connected: boolean;
    supported: boolean;
  }[];
  selections: Partial<
    Record<
      "FACEBOOK" | "INSTAGRAM",
      { externalIntegrationId: string; displayName: string }
    >
  >;
  error?: { status: string; message: string };
}

const CHANNEL_LABELS: Record<SocialJobDTO["channel"], string> = {
  FACEBOOK: "Facebook",
  INSTAGRAM: "Instagram",
};

const TONE_BADGE: Record<PostizStatusTone, string> = {
  ok: "bg-emerald-500/15 text-emerald-300",
  warn: "bg-amber-500/15 text-amber-300",
  error: "bg-red-500/15 text-red-300",
  neutral: "bg-white/10 text-navy-100/60",
};

// ---------------------------------------------------------------------------
// Resumo da fila — derivado dos jobs já carregados
// ---------------------------------------------------------------------------

interface QueueSummary {
  prontos: number;
  agendados: number;
  publicando: number;
  publicados: number;
  falhas: number;
  incertos: number;
}

function summarize(
  prontos: ContentPostDTO[],
  jobsByPost: Record<string, SocialJobDTO[]>,
): QueueSummary {
  const summary: QueueSummary = {
    prontos: prontos.length,
    agendados: 0,
    publicando: 0,
    publicados: 0,
    falhas: 0,
    incertos: 0,
  };
  for (const jobs of Object.values(jobsByPost)) {
    for (const job of jobs) {
      const display = resolveJobDisplayStatus(job);
      if (display.kind === "AGENDADO") summary.agendados += 1;
      else if (display.kind === "PUBLICANDO") summary.publicando += 1;
      else if (display.kind === "PUBLICADO") summary.publicados += 1;
      else if (display.kind === "FALHA") summary.falhas += 1;
      else if (display.kind === "RESULTADO_INCERTO") summary.incertos += 1;
    }
  }
  return summary;
}

function SummaryCard({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: PostizStatusTone;
}) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/5 px-3 py-2.5">
      <dd
        className={`text-lg font-semibold ${
          value === 0
            ? "text-navy-100/35"
            : tone === "ok"
              ? "text-emerald-300"
              : tone === "warn"
                ? "text-amber-300"
                : tone === "error"
                  ? "text-red-300"
                  : "text-white"
        }`}
      >
        {value}
      </dd>
      <dt className="text-[11px] text-navy-100/45">{label}</dt>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Banner do estado da integração
// ---------------------------------------------------------------------------

function IntegrationBanner({
  status,
  postiz,
  clientId,
}: {
  status: PostizUiStatus;
  postiz: PostizDTO;
  clientId: string;
}) {
  const selected = (["FACEBOOK", "INSTAGRAM"] as const)
    .map((channel) => ({ channel, selection: postiz.selections[channel] }))
    .filter((row) => row.selection);

  return (
    <div
      className={`rounded-xl border p-4 ${
        status.tone === "ok"
          ? "border-emerald-500/25 bg-emerald-500/5"
          : status.tone === "error"
            ? "border-red-400/25 bg-red-500/5"
            : status.tone === "warn"
              ? "border-amber-500/25 bg-amber-500/5"
              : "border-white/10 bg-white/5"
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-white">
              {status.providerLabel}
            </span>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONE_BADGE[status.tone]}`}
            >
              <span aria-hidden="true">●</span>
              {status.label}
            </span>
          </div>
          <p className="mt-1 max-w-2xl text-xs text-navy-100/60">
            {status.description}
          </p>
          {selected.length > 0 && (
            <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-navy-100/70">
              {selected.map(({ channel, selection }) => (
                <li key={channel}>
                  <span className="text-navy-100/45">
                    {CHANNEL_LABELS[channel]}:
                  </span>{" "}
                  {selection!.displayName}
                </li>
              ))}
            </ul>
          )}
        </div>
        {!status.canPublish && (
          <a
            href={`/dashboard/clientes/${clientId}?tab=integracoes`}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-cyan-500/30 px-3 py-1.5 text-sm font-medium text-cyan-300 transition-colors hover:bg-cyan-500/10"
          >
            <Settings2 className="h-3.5 w-3.5" />
            Configurar integração
          </a>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Linha por canal
// ---------------------------------------------------------------------------

function JobRow({
  job,
  providerLabel,
  accountName,
  onChanged,
}: {
  job: SocialJobDTO;
  providerLabel: string;
  accountName?: string;
  onChanged: () => void;
}) {
  const [acting, setActing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const display = resolveJobDisplayStatus(job);

  const call = async (url: string, confirmText?: string) => {
    if (confirmText && !window.confirm(confirmText)) return;
    setActing(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(url, { method: "POST" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || "Não foi possível concluir a ação.");
      } else if (json.outcome) {
        setNotice(json.message ?? null);
      }
      onChanged();
    } finally {
      setActing(false);
    }
  };

  const humanError = humanJobError(job.lastErrorCode, job.lastErrorMessage);

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-white/10 bg-navy-950/30 p-2.5 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-medium text-white">
            {CHANNEL_LABELS[job.channel]}
          </span>
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] ${TONE_BADGE[display.tone]}`}
          >
            <span aria-hidden="true">●</span>
            {display.label}
          </span>
          {accountName && (
            <span className="text-navy-100/45">· {accountName}</span>
          )}
        </div>

        {job.publishedAt && (
          <p className="mt-1 text-xs text-emerald-300/80">
            Publicado em {new Date(job.publishedAt).toLocaleString("pt-BR")}
            {job.permalinkUrl && (
              <>
                {" · "}
                <a
                  href={job.permalinkUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 underline underline-offset-2"
                >
                  Ver publicação
                  <ExternalLink className="h-3 w-3" />
                </a>
              </>
            )}
          </p>
        )}

        {display.kind === "RESULTADO_INCERTO" ? (
          <p className="mt-1 flex items-start gap-1.5 text-xs text-amber-300">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            Não foi possível confirmar se a publicação foi concluída. Verifique
            no {providerLabel} antes de enviar de novo.
          </p>
        ) : (
          humanError && (
            <p className="mt-1 flex items-start gap-1.5 text-xs text-red-400">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {humanError}
            </p>
          )
        )}

        {notice && <p className="mt-1 text-xs text-cyan-300">{notice}</p>}
        {error && (
          <p role="alert" className="mt-1 text-xs text-red-400">
            {error}
          </p>
        )}
      </div>

      <div className="flex shrink-0 flex-wrap gap-2">
        {display.canReconcile && (
          <button
            type="button"
            onClick={() =>
              call(`/api/social-publications/${job.id}/postiz-reconcile`)
            }
            disabled={acting}
            title="Consulta o provider e só libera novo envio se confirmar que nada foi publicado"
            className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 px-2.5 py-1 text-xs font-semibold text-amber-200 transition-colors hover:bg-amber-500/10 disabled:opacity-50"
          >
            {acting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Search className="h-3.5 w-3.5" />
            )}
            Verificar publicação
          </button>
        )}
        {display.canRetry && (
          <button
            type="button"
            onClick={() =>
              call(`/api/social-publications/jobs/${job.id}/retry`)
            }
            disabled={acting}
            className="inline-flex items-center gap-1 rounded-lg border border-amber-500/30 px-2.5 py-1 text-xs font-medium text-amber-300 transition-colors hover:bg-amber-500/10 disabled:opacity-50"
          >
            {acting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RotateCcw className="h-3.5 w-3.5" />
            )}
            Tentar novamente
          </button>
        )}
        {display.canPublishNow && (
          <button
            type="button"
            onClick={() =>
              call(
                `/api/social-publications/${job.id}/publish-now`,
                `Publicar ${CHANNEL_LABELS[job.channel]} agora?`,
              )
            }
            disabled={acting}
            className="inline-flex items-center gap-1 rounded-lg bg-cyan-500/90 px-2.5 py-1 text-xs font-semibold text-navy-950 transition-colors hover:bg-cyan-400 disabled:opacity-50"
          >
            {acting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
            Publicar agora
          </button>
        )}
      </div>
    </div>
  );
}

function PostCard({
  post,
  jobs,
  postiz,
  providerLabel,
  action,
  onChanged,
}: {
  post: ContentPostDTO;
  jobs: SocialJobDTO[];
  postiz: PostizDTO | null;
  providerLabel: string;
  action?: React.ReactNode;
  onChanged: () => void;
}) {
  return (
    <article className="rounded-xl border border-white/10 bg-white/5 p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-navy-100/50">
            <span className="rounded-full bg-white/5 px-2 py-0.5 font-medium text-cyan-300">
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
            <span className="text-navy-100/35">· Motor: {providerLabel}</span>
          </div>
          <p className="line-clamp-2 whitespace-pre-wrap text-sm text-white">
            {post.description || (
              <span className="text-navy-100/30">Sem legenda</span>
            )}
          </p>
          {post.publishError && (
            <p className="mt-1 inline-flex items-center gap-1 text-xs text-red-400">
              <AlertTriangle className="h-3.5 w-3.5" />
              {post.publishError}
            </p>
          )}
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>

      {jobs.length > 0 && (
        <div className="mt-3 space-y-2 border-t border-white/5 pt-3">
          {jobs.map((job) => (
            <JobRow
              key={job.id}
              job={job}
              providerLabel={providerLabel}
              accountName={
                postiz?.selections[job.channel]?.displayName ?? undefined
              }
              onChanged={onChanged}
            />
          ))}
        </div>
      )}
    </article>
  );
}

function EmptyState({
  title,
  hint,
  href,
  linkLabel,
}: {
  title: string;
  hint: string;
  href?: string;
  linkLabel?: string;
}) {
  return (
    <div className="rounded-xl border border-dashed border-white/10 p-6 text-center">
      <p className="text-sm text-navy-100/60">{title}</p>
      <p className="mx-auto mt-1 max-w-md text-xs text-navy-100/40">{hint}</p>
      {href && linkLabel && (
        <a
          href={href}
          className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/30 px-3 py-1.5 text-sm font-medium text-cyan-300 transition-colors hover:bg-cyan-500/10"
        >
          {linkLabel}
          <ChevronRight className="h-3.5 w-3.5" />
        </a>
      )}
    </div>
  );
}

export function PublicacoesTab({ clientId }: { clientId: string }) {
  const [prontos, setProntos] = useState<ContentPostDTO[]>([]);
  const [publicados, setPublicados] = useState<ContentPostDTO[]>([]);
  const [jobsByPost, setJobsByPost] = useState<Record<string, SocialJobDTO[]>>(
    {},
  );
  const [postiz, setPostiz] = useState<PostizDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [publishing, setPublishing] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "ok" | "warn";
    message: string;
  } | null>(null);

  const fetchData = useCallback(async () => {
    try {
      const [postsRes, postizRes] = await Promise.all([
        fetch(`/api/painel/clientes/${clientId}/publicacoes`),
        fetch(`/api/painel/clientes/${clientId}/postiz`),
      ]);

      const posts = postsRes.ok
        ? await postsRes.json()
        : { prontos: [], publicados: [] };
      setProntos(posts.prontos ?? []);
      setPublicados(posts.publicados ?? []);
      setPostiz(
        postizRes.ok ? ((await postizRes.json()).postiz ?? null) : null,
      );

      // Uma requisição de status por post — a mesma quantidade que os cards
      // faziam sozinhos antes, só que agora centralizada e reaproveitada
      // pelo resumo da fila.
      const all: ContentPostDTO[] = [
        ...(posts.prontos ?? []),
        ...(posts.publicados ?? []),
      ].filter((post: ContentPostDTO) => post.channels.length > 0);

      const entries = await Promise.all(
        all.map(async (post) => {
          try {
            const res = await fetch(
              `/api/social-publications/${post.id}/status`,
            );
            if (!res.ok) return [post.id, []] as const;
            const json = await res.json();
            return [post.id, (json.jobs ?? []) as SocialJobDTO[]] as const;
          } catch {
            return [post.id, [] as SocialJobDTO[]] as const;
          }
        }),
      );
      setJobsByPost(Object.fromEntries(entries));
      setLoadError(false);
    } catch {
      // `fetch` rejeita quando a requisição nem chega ao servidor (dev server
      // reiniciando, conexão caindo, offline). Sem este catch a exceção
      // escapava do efeito e derrubava a aba no overlay de erro.
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, [clientId]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const status = useMemo(
    () => (postiz ? resolvePostizStatus(postiz) : null),
    [postiz],
  );
  const summary = useMemo(
    () => summarize(prontos, jobsByPost),
    [prontos, jobsByPost],
  );
  const providerLabel = status?.providerLabel ?? "Legado (N8N/Meta)";
  const isLegacy = !postiz || postiz.provider !== "POSTIZ";

  /**
   * Disparo do post inteiro pelo fluxo legado (automação N8N). Preservado de
   * propósito: é o único caminho de publicação de quem não usa Postiz. Para
   * cliente POSTIZ ele não aparece — cada canal publica pelo próprio job, e
   * oferecer os dois seria convidar a publicação em duplicidade.
   */
  const publishLegacy = async (postId: string) => {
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
      setFeedback(
        (json.triggered ?? 0) > 0
          ? {
              type: "ok",
              message:
                "Enviado para publicação. O status muda para Publicado quando o N8N confirmar.",
            }
          : {
              type: "warn",
              message:
                "Nenhuma automação de publicação configurada no N8N ainda (categoria post-publish).",
            },
      );
      await fetchData();
    } finally {
      setPublishing(null);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4" aria-busy="true">
        <div className="flex items-center gap-2 text-sm text-navy-100/40">
          <Loader2 className="h-4 w-4 animate-spin" />
          Carregando publicações...
        </div>
        <div className="h-20 animate-pulse rounded-xl bg-white/5" />
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-16 animate-pulse rounded-xl bg-white/5" />
          ))}
        </div>
        <div className="h-24 animate-pulse rounded-xl bg-white/5" />
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="rounded-xl border border-red-400/20 bg-red-500/10 p-6 text-center">
        <p className="inline-flex items-center gap-1.5 text-sm text-red-200">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          Não foi possível carregar as publicações deste cliente.
        </p>
        <p className="mx-auto mt-1 max-w-md text-xs text-navy-100/45">
          Sem resposta do servidor. Verifique a conexão e tente de novo.
        </p>
        <button
          type="button"
          onClick={() => {
            setLoading(true);
            fetchData();
          }}
          className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/30 px-3 py-1.5 text-sm font-medium text-cyan-300 transition-colors hover:bg-cyan-500/10"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Tentar de novo
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <header>
        <h2 className="text-sm font-semibold text-white">Publicações</h2>
        <p className="text-xs text-navy-100/45">
          Gerencie conteúdos aprovados e acompanhe o envio para as redes
          sociais.
        </p>
      </header>

      {status && postiz && (
        <IntegrationBanner
          status={status}
          postiz={postiz}
          clientId={clientId}
        />
      )}

      <dl
        aria-label="Resumo da fila de publicação"
        className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6"
      >
        <SummaryCard label="Prontos" value={summary.prontos} tone="neutral" />
        <SummaryCard
          label="Agendados"
          value={summary.agendados}
          tone="neutral"
        />
        <SummaryCard
          label="Publicando"
          value={summary.publicando}
          tone="warn"
        />
        <SummaryCard label="Publicados" value={summary.publicados} tone="ok" />
        <SummaryCard label="Falhas" value={summary.falhas} tone="error" />
        <SummaryCard label="Incertos" value={summary.incertos} tone="warn" />
      </dl>

      {feedback && (
        <div
          role="status"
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
        <h3 className="mb-3 text-sm font-semibold text-white">
          Prontos para publicar{" "}
          <span className="text-navy-100/40">({prontos.length})</span>
        </h3>
        {prontos.length === 0 ? (
          <EmptyState
            title="Nenhuma publicação pronta."
            hint="Aprove um conteúdo no Calendário Editorial para enviá-lo às redes."
            href={`/dashboard/clientes/${clientId}?tab=calendario`}
            linkLabel="Ir para Calendário Editorial"
          />
        ) : (
          <div className="space-y-3">
            {prontos.map((post) => (
              <PostCard
                key={post.id}
                post={post}
                jobs={jobsByPost[post.id] ?? []}
                postiz={postiz}
                providerLabel={providerLabel}
                onChanged={fetchData}
                action={
                  isLegacy ? (
                    <button
                      type="button"
                      onClick={() => publishLegacy(post.id)}
                      disabled={publishing === post.id}
                      title="Dispara a automação de publicação do N8N para este post"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500/90 px-3 py-1.5 text-sm font-semibold text-navy-950 transition-colors hover:bg-cyan-400 disabled:opacity-50"
                    >
                      {publishing === post.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Send className="h-3.5 w-3.5" />
                      )}
                      Publicar
                    </button>
                  ) : undefined
                }
              />
            ))}
          </div>
        )}
      </section>

      <section>
        <h3 className="mb-3 text-sm font-semibold text-white">
          Publicados{" "}
          <span className="text-navy-100/40">({publicados.length})</span>
        </h3>
        {publicados.length === 0 ? (
          <EmptyState
            title="Nenhuma publicação concluída ainda."
            hint="Suas publicações concluídas aparecerão aqui."
          />
        ) : (
          <div className="space-y-3">
            {publicados.map((post) => (
              <PostCard
                key={post.id}
                post={post}
                jobs={jobsByPost[post.id] ?? []}
                postiz={postiz}
                providerLabel={providerLabel}
                onChanged={fetchData}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
