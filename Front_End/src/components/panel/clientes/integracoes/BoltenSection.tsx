"use client";

/**
 * Vínculo do cliente com um projeto Bolten (PR 2 da integração).
 *
 * Só se escolhe projeto de uma lista que o servidor acabou de ler da Bolten —
 * não existe campo livre de project_id. Desvincular remove o vínculo só na
 * LeadForge: o projeto na Bolten não é alterado. As ações aparecem para quem
 * o servidor diz que pode gerenciar (admin); as rotas exigem admin de
 * qualquer jeito.
 */

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Boxes, ChevronRight, Loader2 } from "lucide-react";

interface BoltenLink {
  projectId: string;
  projectName: string | null;
  validatedAt: string | null;
}

interface BoltenStatus {
  configured: boolean;
  canManage: boolean;
  link: BoltenLink | null;
}

interface ProjectOption {
  id: string;
  name: string;
  linkedTo: "THIS" | "OTHER" | null;
}

interface ProjectList {
  projects: ProjectOption[];
  truncated: boolean;
  total: number;
}

/** O começo do id basta para conferir; o valor inteiro fica no title. */
function maskId(id: string): string {
  return `${id.slice(0, 8)}…`;
}

function fmtDateTime(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1">
      <span className="text-xs text-navy-100/45">{label}</span>
      <span className="text-right text-xs font-medium text-white">{value}</span>
    </div>
  );
}

export function BoltenSection({ clientId }: { clientId: string }) {
  const base = `/api/painel/clientes/${clientId}/bolten`;
  const [data, setData] = useState<BoltenStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [picker, setPicker] = useState(false);
  const [list, setList] = useState<ProjectList | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [choice, setChoice] = useState("");
  const [confirmUnlink, setConfirmUnlink] = useState(false);
  const [busy, setBusy] = useState<"list" | "link" | "unlink" | null>(null);
  const [feedback, setFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(base);
      setData(res.ok ? ((await res.json()).bolten ?? null) : null);
    } catch {
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [base]);

  useEffect(() => {
    load();
  }, [load]);

  const loadProjects = async () => {
    setBusy("list");
    setListError(null);
    setList(null);
    try {
      const res = await fetch(`${base}/projects`);
      const json = await res.json().catch(() => ({}));
      if (res.ok) setList(json as ProjectList);
      else setListError(json.error ?? "Não foi possível listar os projetos.");
    } catch {
      setListError("Não foi possível alcançar o servidor.");
    } finally {
      setBusy(null);
    }
  };

  const openPicker = () => {
    setPicker(true);
    setConfirmUnlink(false);
    setFeedback(null);
    setChoice("");
    loadProjects();
  };

  const link = async () => {
    setBusy("link");
    setFeedback(null);
    try {
      const res = await fetch(`${base}/link`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: choice }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        setFeedback({
          ok: true,
          text: `Cliente vinculado ao projeto “${json.bolten?.link?.projectName ?? "Bolten"}”.`,
        });
        setPicker(false);
        await load();
      } else {
        setFeedback({
          ok: false,
          text: json.error ?? "Não foi possível vincular.",
        });
      }
    } catch {
      setFeedback({ ok: false, text: "Não foi possível alcançar o servidor." });
    } finally {
      setBusy(null);
    }
  };

  const unlink = async () => {
    setBusy("unlink");
    setFeedback(null);
    try {
      const res = await fetch(`${base}/link`, { method: "DELETE" });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        setFeedback({
          ok: true,
          text: "Vínculo removido na LeadForge. Nada foi alterado na Bolten.",
        });
        setConfirmUnlink(false);
        await load();
      } else {
        setFeedback({
          ok: false,
          text: json.error ?? "Não foi possível desvincular.",
        });
      }
    } catch {
      setFeedback({ ok: false, text: "Não foi possível alcançar o servidor." });
    } finally {
      setBusy(null);
    }
  };

  if (loading) {
    return (
      <section
        aria-busy="true"
        className="mt-6 rounded-xl border border-white/10 bg-white/5 p-5"
      >
        <div className="flex items-center gap-2 text-sm text-navy-100/40">
          <Loader2 className="h-4 w-4 animate-spin" />
          Carregando vínculo Bolten...
        </div>
      </section>
    );
  }

  if (!data) {
    return (
      <section className="mt-6 rounded-xl border border-white/10 bg-white/5 p-5">
        <p className="inline-flex items-center gap-1.5 text-sm text-amber-300">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          Não foi possível carregar o vínculo Bolten.
        </p>
        <button
          type="button"
          onClick={() => {
            setLoading(true);
            load();
          }}
          className="mt-3 rounded-lg border border-white/10 px-3 py-1.5 text-sm font-medium text-navy-100/70 transition-colors hover:bg-white/5"
        >
          Tentar de novo
        </button>
      </section>
    );
  }

  const linked = data.link;
  const canPick = data.canManage && data.configured;

  return (
    <section
      aria-label="Bolten"
      className="mt-6 rounded-xl border border-white/10 bg-white/5 p-5"
    >
      <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/5 text-violet-300/80">
            <Boxes className="h-4.5 w-4.5" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-white">Bolten</p>
            <p className="text-xs text-navy-100/40">
              Projeto do cliente na Bolten — a LeadForge só lê, nunca altera.
            </p>
          </div>
        </div>
        <span
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
            linked
              ? "bg-emerald-500/15 text-emerald-300"
              : "bg-white/10 text-navy-100/60"
          }`}
        >
          <span aria-hidden="true">●</span>
          {linked ? "Conectado" : "Não conectado"}
        </span>
      </header>

      {!data.configured && (
        <p className="mb-4 inline-flex items-center gap-1.5 rounded-lg border border-amber-400/20 bg-amber-400/5 p-3 text-xs text-amber-200">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          Integração Bolten desabilitada: configure BOLTEN_API_KEY no servidor.
        </p>
      )}

      {linked && (
        <div className="mb-4 divide-y divide-white/5 rounded-lg border border-white/10 bg-navy-950/20 px-3 py-1">
          <Field label="Projeto" value={linked.projectName ?? "—"} />
          <Field
            label="Project ID"
            value={
              <span title={linked.projectId}>{maskId(linked.projectId)}</span>
            }
          />
          <Field
            label="Última validação"
            value={fmtDateTime(linked.validatedAt)}
          />
        </div>
      )}

      {data.canManage && (
        <div className="flex flex-wrap items-center gap-2">
          {canPick && (
            <button
              type="button"
              onClick={() => (picker ? setPicker(false) : openPicker())}
              aria-expanded={picker}
              className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500/90 px-3 py-1.5 text-sm font-semibold text-navy-950 transition-colors hover:bg-cyan-400"
            >
              {linked ? "Trocar vínculo" : "Conectar"}
              <ChevronRight
                className={`h-3.5 w-3.5 transition-transform ${picker ? "rotate-90" : ""}`}
              />
            </button>
          )}
          {linked && (
            <button
              type="button"
              onClick={() => {
                setConfirmUnlink(true);
                setPicker(false);
                setFeedback(null);
              }}
              className="rounded-lg border border-red-400/30 px-3 py-1.5 text-sm font-medium text-red-200/80 transition-colors hover:bg-red-500/10"
            >
              Desvincular
            </button>
          )}
        </div>
      )}

      {confirmUnlink && linked && (
        <div className="mt-4 rounded-lg border border-red-400/20 bg-red-500/5 p-3 text-xs text-navy-100/80">
          <p>
            Remover o vínculo com “
            {linked.projectName ?? maskId(linked.projectId)}” só na LeadForge? O
            projeto, os contatos e as oportunidades na Bolten não são alterados.
          </p>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={unlink}
              disabled={busy === "unlink"}
              className="inline-flex items-center gap-1.5 rounded-lg bg-red-500/90 px-3 py-1.5 text-sm font-semibold text-white hover:bg-red-500 disabled:opacity-50"
            >
              {busy === "unlink" && (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              )}
              Confirmar desvínculo
            </button>
            <button
              type="button"
              onClick={() => setConfirmUnlink(false)}
              className="rounded-lg border border-white/10 px-3 py-1.5 text-sm text-navy-100/70 hover:bg-white/5"
            >
              Voltar
            </button>
          </div>
        </div>
      )}

      {picker && canPick && (
        <div className="mt-4 space-y-3 rounded-lg border border-cyan-400/20 bg-navy-950/35 p-4">
          <p className="text-xs font-medium text-navy-100/60">
            Projeto na Bolten
          </p>
          {busy === "list" && (
            <p className="inline-flex items-center gap-1.5 text-xs text-navy-100/50">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Lendo projetos da Bolten...
            </p>
          )}
          {listError && (
            <div role="alert" className="text-xs text-red-300">
              <p>{listError}</p>
              <button
                type="button"
                onClick={loadProjects}
                className="mt-2 rounded-lg border border-white/10 px-3 py-1 text-xs text-navy-100/70 hover:bg-white/5"
              >
                Tentar de novo
              </button>
            </div>
          )}
          {list?.truncated && (
            <p className="inline-flex items-start gap-1.5 text-xs text-amber-200">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />A Bolten
              devolveu {list.projects.length} de {list.total} projetos. Projetos
              fora desta lista não podem ser vinculados por aqui.
            </p>
          )}
          {list && list.projects.length === 0 && (
            <p className="text-xs text-navy-100/50">
              Nenhum projeto disponível na conta Bolten.
            </p>
          )}
          {list && list.projects.length > 0 && (
            <fieldset className="space-y-1.5">
              <legend className="sr-only">Escolha o projeto</legend>
              {list.projects.map((p) => {
                const other = p.linkedTo === "OTHER";
                return (
                  <label
                    key={p.id}
                    className={`flex items-center justify-between gap-2 rounded-lg border border-white/10 px-3 py-2 text-sm ${
                      other
                        ? "cursor-not-allowed opacity-50"
                        : "cursor-pointer hover:bg-white/5"
                    }`}
                  >
                    <span className="inline-flex items-center gap-2 text-white">
                      <input
                        type="radio"
                        name="bolten-project"
                        value={p.id}
                        checked={choice === p.id}
                        disabled={other}
                        onChange={() => setChoice(p.id)}
                      />
                      {p.name}
                    </span>
                    <span className="text-xs text-navy-100/45">
                      {other
                        ? "vinculado a outro cliente"
                        : p.linkedTo === "THIS"
                          ? "vínculo atual"
                          : maskId(p.id)}
                    </span>
                  </label>
                );
              })}
            </fieldset>
          )}
          {list && list.projects.length > 0 && (
            <button
              type="button"
              onClick={link}
              disabled={!choice || busy === "link"}
              className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500/90 px-3 py-1.5 text-sm font-semibold text-navy-950 transition-colors hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy === "link" && (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              )}
              Vincular projeto
            </button>
          )}
        </div>
      )}

      {feedback && (
        <p
          role={feedback.ok ? "status" : "alert"}
          className={`mt-3 text-xs ${feedback.ok ? "text-emerald-300" : "text-red-300"}`}
        >
          {feedback.text}
        </p>
      )}
    </section>
  );
}
