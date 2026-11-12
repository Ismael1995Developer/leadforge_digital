"use client";

/**
 * Ideias de funcionalidade (Feature-021.5): o cliente sugere e vota. O servidor
 * decide o que aparece, conta os votos e guarda uma sugestão pendente até a
 * LeadForge aprovar. Texto puro.
 */

import { useState } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  IDEA_STATUS_LABEL,
  type FlowIdeaDTO,
} from "@backend/lib/saas-ideas/status";
import { flowFetch, jsonInit, useFlowResource, type ApiError } from "./api";
import { EmptyBlock, ErrorBlock, LoadingBlock } from "./FlowStates";

const campo =
  "w-full rounded-md border border-border bg-background px-3 py-2 text-sm";

export function FlowIdeias() {
  const lista = useFlowResource<{ items: FlowIdeaDTO[] }>("/api/flow/ideias");
  const [form, setForm] = useState({ title: "", description: "" });
  const [erro, setErro] = useState<ApiError | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const sugerir = async (e: React.FormEvent) => {
    e.preventDefault();
    setOcupado(true);
    setErro(null);
    setAviso(null);
    const r = await flowFetch("/api/flow/ideias", jsonInit("POST", form));
    setOcupado(false);
    if (!r.ok) {
      setErro(r.error);
      return;
    }
    setForm({ title: "", description: "" });
    setAviso("Obrigado! Sua ideia está em análise e logo aparece aqui.");
    await lista.reload();
  };

  const votar = async (i: FlowIdeaDTO) => {
    setErro(null);
    const r = await flowFetch(
      `/api/flow/ideias/${i.id}/voto`,
      jsonInit("PUT", { voted: !i.voted }),
    );
    if (!r.ok) setErro(r.error);
    else await lista.reload();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Ideias</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Sugira melhorias e vote nas que mais importam para você.
        </p>
      </div>

      <form
        onSubmit={sugerir}
        className="space-y-3 rounded-lg border border-border p-4"
      >
        <div>
          <label htmlFor="ideia-titulo" className="mb-1 block text-sm">
            Sua ideia
          </label>
          <input
            id="ideia-titulo"
            className={campo}
            value={form.title}
            maxLength={100}
            required
            onChange={(e) => setForm({ ...form, title: e.target.value })}
          />
        </div>
        <div>
          <label htmlFor="ideia-descricao" className="mb-1 block text-sm">
            Como ela ajudaria você?
          </label>
          <textarea
            id="ideia-descricao"
            className={campo}
            rows={3}
            value={form.description}
            maxLength={1000}
            required
            onChange={(e) => setForm({ ...form, description: e.target.value })}
          />
        </div>
        <Button type="submit" size="sm" disabled={ocupado}>
          Enviar ideia
        </Button>
      </form>

      {aviso && (
        <p role="status" className="text-sm text-muted-foreground">
          {aviso}
        </p>
      )}
      {erro && (
        <p role="alert" className="text-sm text-destructive">
          {erro.message}
        </p>
      )}

      {lista.value.state === "loading" && <LoadingBlock />}
      {lista.value.state === "error" && (
        <ErrorBlock error={lista.value.error} onRetry={lista.reload} />
      )}
      {lista.value.state === "ready" &&
        (lista.value.data.items.length === 0 ? (
          <EmptyBlock
            title="Nenhuma ideia ainda"
            hint="Seja o primeiro a sugerir."
          />
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {lista.value.data.items.map((i) => {
              const votavel =
                i.status === "OPEN" ||
                i.status === "PLANNED" ||
                i.status === "IN_PROGRESS";
              return (
                <li
                  key={i.id}
                  className="flex flex-wrap items-start justify-between gap-3 px-4 py-3"
                >
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">
                      {i.title}{" "}
                      <Badge
                        variant={
                          i.status === "LAUNCHED" ? "success" : "default"
                        }
                        size="sm"
                      >
                        {IDEA_STATUS_LABEL[i.status]}
                      </Badge>
                    </p>
                    <p className="mt-1 whitespace-pre-line text-sm text-muted-foreground">
                      {i.description}
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant={i.voted ? "primaryContrast" : "outline"}
                    aria-pressed={i.voted}
                    disabled={!votavel}
                    onClick={() => votar(i)}
                  >
                    {i.voted ? "Votou" : "Votar"} · {i.votes}
                  </Button>
                </li>
              );
            })}
          </ul>
        ))}
    </div>
  );
}
