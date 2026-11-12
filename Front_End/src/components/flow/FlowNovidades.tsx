"use client";

/**
 * Central de novidades do cliente SaaS (Feature-020.5): o que mudou no
 * sistema, da mais nova para a mais antiga. O servidor escolhe o que esta
 * organização vê (plano e produto); a tela só mostra. Abrir a central marca as
 * novidades como lidas, só para quem abriu, e a marca "Novo" fica visível
 * nesta visita para que ninguém perca o que é recente.
 */

import { useEffect, useRef } from "react";

import { Badge } from "@/components/ui/Badge";
import type { FlowNewsDTO } from "@backend/lib/saas-announcements/types";
import { flowFetch, jsonInit, useFlowResource } from "./api";
import { EmptyBlock, ErrorBlock, LoadingBlock } from "./FlowStates";

function when(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : new Intl.DateTimeFormat("pt-BR", { dateStyle: "long" }).format(d);
}

export function FlowNovidades() {
  const news = useFlowResource<{ items: FlowNewsDTO[]; unread: number }>(
    "/api/flow/novidades",
  );
  const marked = useRef(false);

  // Marca como lidas depois de mostrar; a marca "Novo" desta visita não some.
  useEffect(() => {
    if (
      news.value.state === "ready" &&
      news.value.data.unread > 0 &&
      !marked.current
    ) {
      marked.current = true;
      void flowFetch("/api/flow/novidades/lidas", jsonInit("POST")).then(() =>
        window.dispatchEvent(new Event("flow:novidades-lidas")),
      );
    }
  }, [news.value]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Novidades</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          O que mudou no LeadForge Flow, da mais recente para a mais antiga.
        </p>
      </div>

      {news.value.state === "loading" ? <LoadingBlock /> : null}
      {news.value.state === "error" ? (
        <ErrorBlock error={news.value.error} onRetry={news.reload} />
      ) : null}
      {news.value.state === "ready" && news.value.data.items.length === 0 ? (
        <EmptyBlock
          title="Nenhuma novidade por enquanto"
          hint="Quando houver uma atualização, ela aparece aqui."
        />
      ) : null}
      {news.value.state === "ready" && news.value.data.items.length > 0 ? (
        <ul className="space-y-3">
          {news.value.data.items.map((item) => (
            <li key={item.id} className="rounded-lg border border-border p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h2 className="min-w-0 break-words text-lg font-semibold">
                  {item.title}
                </h2>
                {!item.read ? (
                  <Badge variant="info" size="sm">
                    Novo
                  </Badge>
                ) : null}
              </div>
              <p className="text-xs text-muted-foreground">
                {when(item.publishedAt)}
              </p>
              <p className="mt-2 whitespace-pre-line text-sm">{item.body}</p>
              {item.linkUrl && item.linkLabel ? (
                <a
                  href={item.linkUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-2 inline-block text-sm font-medium underline underline-offset-2 focus-visible:outline focus-visible:outline-2"
                >
                  {item.linkLabel}
                </a>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
