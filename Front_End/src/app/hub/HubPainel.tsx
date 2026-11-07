"use client";

import { useRef, useState } from "react";

import type { HubHome } from "@backend/lib/client-hub/access";
import { ProgressBar } from "@/components/panel/shared/ProgressBar";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { Skeleton } from "@/components/ui/Skeleton";

const STATUS_LABEL: Record<string, string> = {
  IN_PROGRESS: "Em andamento",
  IN_REVIEW: "Em revisão",
  APPROVED: "Concluído",
};

function formatWhen(value: string): string {
  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "long",
    timeZone: "America/Sao_Paulo",
  }).format(new Date(value));
}

export function HubPainel({
  initial,
  loadError,
}: {
  initial: HubHome | null;
  loadError: string | null;
}) {
  const feedbackRef = useRef<HTMLParagraphElement>(null);
  const [home, setHome] = useState(initial);
  const [error, setError] = useState(loadError);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [token, setToken] = useState("");
  const [comments, setComments] = useState<Record<string, string>>({});

  const announce = (message: string) => {
    setFeedback(message);
    queueMicrotask(() => feedbackRef.current?.focus());
  };

  const reload = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/hub/projetos");
      const json = (await res.json()) as HubHome & { error?: string };
      if (!res.ok) {
        setError(json.error ?? "Não foi possível carregar o Hub.");
        return;
      }
      setHome(json);
    } catch {
      setError("Não foi possível carregar o Hub.");
    } finally {
      setLoading(false);
    }
  };

  const accept = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/hub/convites/aceitar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(json.error ?? "Não foi possível aceitar o convite.");
        return;
      }
      setToken("");
      // O estado nasce da prop `initial`; `router.refresh()` não o trocaria.
      await reload();
      announce("Convite aceito.");
    } catch {
      setError("Não foi possível aceitar o convite.");
    } finally {
      setLoading(false);
    }
  };

  const decide = async (
    projectId: string,
    decision: "APPROVE" | "REQUEST_CHANGES",
  ) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/hub/projetos/decisao", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId,
          decision,
          comment: comments[projectId] ?? "",
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(json.error ?? "Não foi possível registrar a decisão.");
        return;
      }
      await reload();
      announce(
        decision === "APPROVE"
          ? "Entrega aprovada."
          : "Pedido de ajuste enviado.",
      );
    } catch {
      setError("Não foi possível registrar a decisão.");
    } finally {
      setLoading(false);
    }
  };

  if (loading && !home) {
    return (
      <main className="min-h-screen overflow-x-hidden bg-background px-4 py-8">
        <div className="mx-auto w-full max-w-3xl space-y-3">
          <Skeleton className="h-8 w-40" />
          <Skeleton className="h-28 w-full" />
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen overflow-x-hidden bg-background px-4 py-8 text-foreground">
      <div className="mx-auto w-full max-w-3xl space-y-4">
        <header className="space-y-1">
          <p className="text-sm text-muted-foreground">Client Hub</p>
          <h1 className="text-2xl font-semibold">
            {home?.organizationName ?? "Sua conta"}
          </h1>
        </header>

        {feedback ? (
          <p
            ref={feedbackRef}
            tabIndex={-1}
            role="status"
            className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {feedback}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="text-sm text-red-700">
            {error}{" "}
            <button
              type="button"
              className="underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => void reload()}
            >
              Tentar de novo
            </button>
          </p>
        ) : null}

        <Card>
          <CardHeader>
            <h2 className="text-lg font-semibold">Resumo</h2>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {home?.linked ? (
              <p>
                Cliente da agência: <strong>{home.clientName}</strong>
              </p>
            ) : (
              <p>{home?.emptyMessage}</p>
            )}
            {!home?.linked ? (
              <form
                className="space-y-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  void accept();
                }}
              >
                <label className="block" htmlFor="hub-token">
                  Código do convite
                </label>
                <input
                  id="hub-token"
                  value={token}
                  autoComplete="off"
                  onChange={(event) => setToken(event.target.value)}
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
                <Button
                  type="submit"
                  variant="primaryContrast"
                  disabled={loading || token.trim().length < 20}
                >
                  {loading ? "Aceitando…" : "Aceitar convite"}
                </Button>
              </form>
            ) : null}
          </CardContent>
        </Card>

        <section aria-label="Projetos" className="space-y-3">
          <h2 className="text-lg font-semibold">Projetos</h2>
          {home?.linked && home.projects.length === 0 ? (
            <Card>
              <CardContent className="pt-6 text-sm">
                {home.emptyMessage}
              </CardContent>
            </Card>
          ) : null}
          {home?.projects.map((project) => {
            const currentDecision = project.decisions.some(
              (item) => item.version === project.version,
            );
            const open =
              home.canApprove && project.deliveryVisible && !currentDecision;
            const comment = comments[project.id] ?? "";
            return (
              <Card key={project.id}>
                <CardHeader className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-base font-semibold">{project.name}</h3>
                    <Badge variant="info">
                      {STATUS_LABEL[project.status] ?? project.status}
                    </Badge>
                    {project.deliveryVisible ? (
                      <Badge variant="success">Entrega visível</Badge>
                    ) : (
                      <Badge>Entrega ainda não publicada</Badge>
                    )}
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {project.stageLabel ?? "Sem etapa"} · prazo{" "}
                    {formatWhen(project.deadline)}
                  </p>
                  {project.progressPercent != null ? (
                    <ProgressBar
                      percent={project.progressPercent}
                      label={`Andamento de ${project.name}`}
                      valueText={`${project.progressPercent}% das etapas`}
                    />
                  ) : null}
                </CardHeader>
                <CardContent className="space-y-3">
                  {project.decisions.length > 0 ? (
                    <ul
                      aria-label={`Decisões de ${project.name}`}
                      className="space-y-2 text-sm"
                    >
                      {project.decisions.map((item) => (
                        <li key={`${project.id}-${item.version}`}>
                          Versão {item.version}:{" "}
                          {item.decision === "APPROVE"
                            ? "aprovada"
                            : "ajustes pedidos"}{" "}
                          em {formatWhen(item.createdAt)}
                          {item.comment ? ` — ${item.comment}` : ""}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {!home.canApprove && project.deliveryVisible ? (
                    <p className="text-sm">Sem permissão para decidir.</p>
                  ) : null}
                  {open ? (
                    <form
                      className="space-y-2"
                      onSubmit={(event) => {
                        event.preventDefault();
                        void decide(project.id, "REQUEST_CHANGES");
                      }}
                    >
                      <label
                        className="block text-sm"
                        htmlFor={`comentario-${project.id}`}
                      >
                        Comentário para pedir ajuste
                      </label>
                      <textarea
                        id={`comentario-${project.id}`}
                        value={comment}
                        onChange={(event) =>
                          setComments((current) => ({
                            ...current,
                            [project.id]: event.target.value,
                          }))
                        }
                        className="min-h-24 w-full rounded-lg border border-border bg-background px-3 py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      />
                      <div className="flex flex-col gap-2 sm:flex-row">
                        <Button
                          type="button"
                          variant="primaryContrast"
                          disabled={loading}
                          onClick={() => void decide(project.id, "APPROVE")}
                        >
                          Aprovar entrega
                        </Button>
                        <Button
                          type="submit"
                          variant="outline"
                          disabled={loading || comment.trim().length === 0}
                        >
                          Pedir ajustes
                        </Button>
                      </div>
                    </form>
                  ) : null}
                </CardContent>
              </Card>
            );
          })}
        </section>
      </div>
    </main>
  );
}
