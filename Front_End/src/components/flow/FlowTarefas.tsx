"use client";

/**
 * Tarefas do cliente SaaS (Feature-017.6): quadro por status, criar, mover e
 * excluir, pelo núcleo de tarefa (`/api/painel/tarefas/itens`). Recorrência,
 * cronômetro e projetos ficam fora do ciclo (D41).
 */

import { useState } from "react";

import { Button } from "@/components/ui/Button";
import { PlanNotice } from "@/components/panel/shared/PlanNotice";
import type { CoreTaskBoard, CoreTaskDTO } from "@backend/lib/tarefas/core";
import type { FlowAccountDTO } from "@backend/lib/saas-quota/account";
import { flowFetch, jsonInit, useFlowResource, type ApiError } from "./api";
import { EmptyBlock, ErrorBlock, LoadingBlock } from "./FlowStates";

const BASE = "/api/painel/tarefas/itens";

function prazo(value: string | null): string | null {
  if (!value) return null;
  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeZone: "America/Sao_Paulo",
  }).format(new Date(value));
}

export function FlowTarefas() {
  const quadro = useFlowResource<CoreTaskBoard>(BASE);
  const conta = useFlowResource<{ account: FlowAccountDTO }>("/api/flow/conta");
  const [titulo, setTitulo] = useState("");
  const [erro, setErro] = useState<ApiError | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [excluindo, setExcluindo] = useState<string | null>(null);

  if (quadro.value.state === "loading") return <LoadingBlock />;
  if (quadro.value.state === "error") {
    return <ErrorBlock error={quadro.value.error} onRetry={quadro.reload} />;
  }
  const board = quadro.value.data;
  const modulo =
    conta.value.state === "ready"
      ? conta.value.data.account.modules.find((m) => m.key === "flow.projetos")
      : undefined;
  const somenteLeitura = modulo?.state === "read_only";

  const executar = async (
    chamar: () => Promise<{ ok: boolean; error?: ApiError }>,
  ) => {
    setOcupado(true);
    setErro(null);
    const r = await chamar();
    setOcupado(false);
    if (!r.ok) {
      setErro(r.error ?? null);
      return false;
    }
    await quadro.reload();
    return true;
  };

  const criar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!titulo.trim()) return;
    const ok = await executar(async () => {
      const r = await flowFetch(
        BASE,
        jsonInit("POST", { title: titulo.trim() }),
      );
      return r.ok ? { ok: true } : { ok: false, error: r.error };
    });
    if (ok) setTitulo("");
  };

  const mover = (task: CoreTaskDTO, status: string) => {
    if (status === task.status) return;
    void executar(async () => {
      const r = await flowFetch(
        `${BASE}/${task.id}/mover`,
        jsonInit("PATCH", { status }),
      );
      return r.ok ? { ok: true } : { ok: false, error: r.error };
    });
  };

  const excluir = async (id: string) => {
    await executar(async () => {
      const r = await flowFetch(`${BASE}/${id}`, { method: "DELETE" });
      return r.ok ? { ok: true } : { ok: false, error: r.error };
    });
    setExcluindo(null);
  };

  const total = board.columns.reduce((n, c) => n + c.tasks.length, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-2xl font-semibold">Tarefas</h1>
        <form onSubmit={criar} className="flex items-end gap-2">
          <div>
            <label htmlFor="nova-tarefa" className="mb-1 block text-sm">
              Nova tarefa
            </label>
            <input
              id="nova-tarefa"
              value={titulo}
              onChange={(e) => setTitulo(e.target.value)}
              disabled={somenteLeitura || ocupado}
              maxLength={200}
              className="h-10 w-64 max-w-full rounded-md border border-border bg-background px-3 text-sm"
              placeholder="Ex.: Ligar para o cliente"
            />
          </div>
          <Button
            variant="primaryContrast"
            type="submit"
            size="sm"
            disabled={somenteLeitura || ocupado || !titulo.trim()}
          >
            Criar
          </Button>
        </form>
      </div>

      {somenteLeitura && (
        <PlanNotice
          error={{
            status: 409,
            code: "PLAN_READ_ONLY",
            message: "Seu plano permite só consultar as tarefas no momento.",
          }}
        />
      )}
      <PlanNotice error={erro} />

      {total === 0 && (
        <EmptyBlock
          title="Nenhuma tarefa ainda"
          hint="Crie a primeira acima e acompanhe o andamento por status."
        />
      )}

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {board.columns.map((col) => (
          <section
            key={col.status}
            aria-label={col.label}
            className="space-y-2"
          >
            <h2 className="flex items-center justify-between text-sm font-semibold">
              <span>{col.label}</span>
              <span className="tabular-nums text-muted-foreground">
                {col.tasks.length}
              </span>
            </h2>
            <ul className="space-y-2">
              {col.tasks.map((t) => (
                <li key={t.id} className="rounded-lg border border-border p-3">
                  <p className="font-medium">{t.title}</p>
                  {prazo(t.dueDate) && (
                    <p className="text-xs text-muted-foreground">
                      Prazo: {prazo(t.dueDate)}
                    </p>
                  )}
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <label className="sr-only" htmlFor={`status-${t.id}`}>
                      Mover {t.title} para
                    </label>
                    <select
                      id={`status-${t.id}`}
                      value={t.status}
                      onChange={(e) => mover(t, e.target.value)}
                      disabled={somenteLeitura || ocupado}
                      className="h-9 rounded-md border border-border bg-background px-2 text-sm"
                    >
                      {board.columns.map((c) => (
                        <option key={c.status} value={c.status}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                    {excluindo === t.id ? (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          variant="destructive"
                          onClick={() => excluir(t.id)}
                        >
                          Confirmar exclusão
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() => setExcluindo(null)}
                        >
                          Cancelar
                        </Button>
                      </>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => setExcluindo(t.id)}
                      >
                        Excluir
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
