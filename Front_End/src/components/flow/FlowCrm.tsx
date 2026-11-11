"use client";

/**
 * Negócios do cliente SaaS (Feature-017.6): quadro por etapa, criar, mover e
 * excluir. Fala com o núcleo de negócio (`/api/painel/crm/negocios`); a tela só
 * desenha o que o servidor devolve e mostra o que ele recusa (limite do plano,
 * só leitura, motivo da perda).
 */

import { useState } from "react";

import { Button } from "@/components/ui/Button";
import { PlanNotice } from "@/components/panel/shared/PlanNotice";
import type { CoreBoard, CoreDealDTO } from "@backend/lib/crm/deals/core";
import type { FlowAccountDTO } from "@backend/lib/saas-quota/account";
import { flowFetch, jsonInit, useFlowResource, type ApiError } from "./api";
import { EmptyBlock, ErrorBlock, LoadingBlock } from "./FlowStates";

const BASE = "/api/painel/crm/negocios";

type Stage = CoreBoard["stages"][number];

export function FlowCrm() {
  const quadro = useFlowResource<CoreBoard>(BASE);
  const conta = useFlowResource<{ account: FlowAccountDTO }>("/api/flow/conta");
  const [titulo, setTitulo] = useState("");
  const [erro, setErro] = useState<ApiError | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [perdendo, setPerdendo] = useState<{
    dealId: string;
    stageId: string;
  } | null>(null);
  const [motivo, setMotivo] = useState("");
  const [excluindo, setExcluindo] = useState<string | null>(null);

  if (quadro.value.state === "loading") return <LoadingBlock />;
  if (quadro.value.state === "error") {
    return <ErrorBlock error={quadro.value.error} onRetry={quadro.reload} />;
  }
  const board = quadro.value.data;
  const crmModulo =
    conta.value.state === "ready"
      ? conta.value.data.account.modules.find((m) => m.key === "flow.crm")
      : undefined;
  const somenteLeitura = crmModulo?.state === "read_only";

  const executar = async (
    acao: () => Promise<{ ok: boolean; error?: ApiError }>,
  ) => {
    setOcupado(true);
    setErro(null);
    const r = await acao();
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

  const mover = async (deal: CoreDealDTO, stage: Stage, reason?: string) => {
    const ok = await executar(async () => {
      const r = await flowFetch(
        `${BASE}/${deal.id}/mover`,
        jsonInit("PATCH", {
          stageId: stage.id,
          ...(reason ? { lossReason: reason } : {}),
        }),
      );
      return r.ok ? { ok: true } : { ok: false, error: r.error };
    });
    if (ok) {
      setPerdendo(null);
      setMotivo("");
    }
  };

  const escolherEtapa = (deal: CoreDealDTO, stageId: string) => {
    const stage = board.stages.find((s) => s.id === stageId);
    if (!stage || stage.id === deal.stageId) return;
    if (stage.category === "LOST") {
      setPerdendo({ dealId: deal.id, stageId: stage.id });
      setMotivo("");
      return;
    }
    void mover(deal, stage);
  };

  const excluir = async (id: string) => {
    await executar(async () => {
      const r = await flowFetch(`${BASE}/${id}`, { method: "DELETE" });
      return r.ok ? { ok: true } : { ok: false, error: r.error };
    });
    setExcluindo(null);
  };

  const total = board.stages.reduce((n, s) => n + s.deals.length, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Negócios</h1>
          <p className="text-sm text-muted-foreground">
            Funil: {board.pipeline.name}
          </p>
        </div>
        <form onSubmit={criar} className="flex items-end gap-2">
          <div>
            <label htmlFor="novo-negocio" className="mb-1 block text-sm">
              Novo negócio
            </label>
            <input
              id="novo-negocio"
              value={titulo}
              onChange={(e) => setTitulo(e.target.value)}
              disabled={somenteLeitura || ocupado}
              maxLength={160}
              className="h-10 w-64 max-w-full rounded-md border border-border bg-background px-3 text-sm"
              placeholder="Ex.: Orçamento da Oficina Silva"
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
            message: "Seu plano permite só consultar o CRM no momento.",
          }}
        />
      )}
      <PlanNotice error={erro} />

      {perdendo && (
        <form
          className="space-y-2 rounded-lg border border-border p-4"
          onSubmit={(e) => {
            e.preventDefault();
            const deal = board.stages
              .flatMap((s) => s.deals)
              .find((d) => d.id === perdendo.dealId);
            const stage = board.stages.find((s) => s.id === perdendo.stageId);
            if (deal && stage) void mover(deal, stage, motivo.trim());
          }}
        >
          <label htmlFor="motivo-perda" className="block text-sm font-medium">
            Motivo da perda
          </label>
          <input
            id="motivo-perda"
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            maxLength={300}
            required
            className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm"
          />
          <div className="flex gap-2">
            <Button
              variant="primaryContrast"
              type="submit"
              size="sm"
              disabled={motivo.trim().length < 3 || ocupado}
            >
              Marcar como perdido
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => setPerdendo(null)}
            >
              Cancelar
            </Button>
          </div>
        </form>
      )}

      {total === 0 && (
        <EmptyBlock
          title="Nenhum negócio ainda"
          hint="Crie o primeiro acima e acompanhe cada etapa do funil."
        />
      )}

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        {board.stages.map((stage) => (
          <section key={stage.id} aria-label={stage.name} className="space-y-2">
            <h2 className="flex items-center justify-between text-sm font-semibold">
              <span>{stage.name}</span>
              <span className="tabular-nums text-muted-foreground">
                {stage.deals.length}
              </span>
            </h2>
            <ul className="space-y-2">
              {stage.deals.map((deal) => (
                <li
                  key={deal.id}
                  className="rounded-lg border border-border p-3"
                >
                  <p className="font-medium">{deal.title}</p>
                  {deal.contactName && (
                    <p className="text-xs text-muted-foreground">
                      {deal.contactName}
                    </p>
                  )}
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <label className="sr-only" htmlFor={`etapa-${deal.id}`}>
                      Mover {deal.title} para
                    </label>
                    <select
                      id={`etapa-${deal.id}`}
                      value={deal.stageId ?? ""}
                      onChange={(e) => escolherEtapa(deal, e.target.value)}
                      disabled={somenteLeitura || ocupado}
                      className="h-9 rounded-md border border-border bg-background px-2 text-sm"
                    >
                      {board.stages.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                    {excluindo === deal.id ? (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          variant="destructive"
                          onClick={() => excluir(deal.id)}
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
                        onClick={() => setExcluindo(deal.id)}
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
