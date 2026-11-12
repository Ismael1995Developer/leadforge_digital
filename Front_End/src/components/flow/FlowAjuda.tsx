"use client";

/**
 * Ajuda do cliente SaaS (Feature-021.2): busca e leitura dos artigos
 * publicados pela LeadForge. Texto puro; o servidor escolhe o que aparece.
 */

import { useEffect, useState } from "react";

import { Button } from "@/components/ui/Button";
import type { FlowHelpArticleDTO } from "@backend/lib/saas-help/repository";
import { useFlowResource } from "./api";
import { EmptyBlock, ErrorBlock, LoadingBlock } from "./FlowStates";

export function FlowAjuda() {
  const [q, setQ] = useState("");
  const [busca, setBusca] = useState("");
  const [categoria, setCategoria] = useState("");
  const [aberto, setAberto] = useState<string | null>(null);

  // Espera o usuário parar de digitar antes de consultar.
  useEffect(() => {
    const t = setTimeout(() => setBusca(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);

  const params = new URLSearchParams();
  if (busca) params.set("q", busca);
  if (categoria) params.set("category", categoria);
  const lista = useFlowResource<{
    items: FlowHelpArticleDTO[];
    categories: string[];
  }>(`/api/flow/ajuda?${params.toString()}`);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Ajuda</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Respostas rápidas sobre o uso do LeadForge Flow.
        </p>
      </div>

      <div className="flex flex-wrap gap-3">
        <div className="min-w-[220px] flex-1">
          <label htmlFor="ajuda-busca" className="mb-1 block text-sm">
            Buscar
          </label>
          <input
            id="ajuda-busca"
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            maxLength={80}
            className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm"
          />
        </div>
        {lista.value.state === "ready" &&
          lista.value.data.categories.length > 0 && (
            <div>
              <label htmlFor="ajuda-categoria" className="mb-1 block text-sm">
                Assunto
              </label>
              <select
                id="ajuda-categoria"
                value={categoria}
                onChange={(e) => setCategoria(e.target.value)}
                className="h-10 rounded-md border border-border bg-background px-3 text-sm"
              >
                <option value="">Todos</option>
                {lista.value.data.categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          )}
      </div>

      {lista.value.state === "loading" && <LoadingBlock />}
      {lista.value.state === "error" && (
        <ErrorBlock error={lista.value.error} onRetry={lista.reload} />
      )}
      {lista.value.state === "ready" &&
        (lista.value.data.items.length === 0 ? (
          <EmptyBlock
            title={
              busca || categoria
                ? "Nenhum artigo encontrado"
                : "Ainda não há artigos publicados"
            }
            hint={busca || categoria ? "Tente outras palavras." : undefined}
          />
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {lista.value.data.items.map((a) => {
              const aberta = aberto === a.id;
              return (
                <li key={a.id} className="px-4 py-3">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-expanded={aberta}
                    aria-controls={`artigo-${a.id}`}
                    onClick={() => setAberto(aberta ? null : a.id)}
                    className="h-auto w-full justify-between whitespace-normal text-left"
                  >
                    <span className="font-medium">{a.title}</span>
                    <span className="text-xs text-muted-foreground">
                      {a.category}
                    </span>
                  </Button>
                  {aberta && (
                    <div
                      id={`artigo-${a.id}`}
                      className="mt-2 whitespace-pre-line px-3 text-sm"
                    >
                      {a.body}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        ))}
    </div>
  );
}
