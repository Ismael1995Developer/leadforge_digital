"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge } from "@frontend/components/ui/Badge";
import { Button } from "@frontend/components/ui/Button";
import {
  IDEA_STATUS_LABEL,
  type AdminIdeaDTO,
  type IdeaStatus,
} from "@backend/lib/saas-ideas/status";

const ACOES: { status: Exclude<IdeaStatus, "PENDING">; label: string }[] = [
  { status: "OPEN", label: "Abrir para votos" },
  { status: "PLANNED", label: "Planejada" },
  { status: "IN_PROGRESS", label: "Em desenvolvimento" },
  { status: "LAUNCHED", label: "Lançada" },
  { status: "DECLINED", label: "Recusar" },
];

/**
 * Moderação das ideias dos clientes (Feature-021.5). Marcar como "Lançada"
 * publica uma novidade para os clientes, uma única vez.
 */
export function SaasIdeiasModeracao() {
  const [items, setItems] = useState<AdminIdeaDTO[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    try {
      const res = await fetch("/api/painel/saas/ideias");
      if (!res.ok) throw new Error("api");
      setItems(((await res.json()) as { items: AdminIdeaDTO[] }).items);
      setErro(null);
    } catch {
      setErro("Não foi possível carregar as ideias.");
    }
  }, []);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const mudar = async (id: string, status: string) => {
    setOcupado(id);
    try {
      const res = await fetch(`/api/painel/saas/ideias/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      if (!res.ok) throw new Error("api");
      await carregar();
    } catch {
      setErro("Não foi possível atualizar a ideia.");
    } finally {
      setOcupado(null);
    }
  };

  return (
    <section aria-labelledby="ideias-titulo" className="space-y-3">
      <h2 id="ideias-titulo" className="text-lg font-semibold">
        Ideias dos clientes
      </h2>
      {erro && (
        <p role="alert" className="text-sm text-orange-200">
          {erro}
        </p>
      )}
      {items === null && !erro && (
        <p role="status" className="text-sm">
          Carregando…
        </p>
      )}
      {items && items.length === 0 && (
        <p role="status" className="text-sm text-navy-100/70">
          Nenhuma ideia enviada ainda.
        </p>
      )}
      {items && items.length > 0 && (
        <ul className="divide-y divide-white/10 rounded-lg border border-white/10">
          {items.map((i) => (
            <li key={i.id} className="space-y-2 px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-medium">{i.title}</p>
                <Badge
                  variant={i.status === "PENDING" ? "warning" : "default"}
                  size="sm"
                >
                  {IDEA_STATUS_LABEL[i.status]} · {i.votes} voto(s)
                </Badge>
              </div>
              <p className="whitespace-pre-line text-sm text-navy-100/70">
                {i.description}
              </p>
              <p className="text-xs text-navy-100/60">{i.organizationName}</p>
              <div className="flex flex-wrap gap-2">
                {ACOES.filter((a) => a.status !== i.status).map((a) => (
                  <Button
                    key={a.status}
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={ocupado === i.id}
                    onClick={() => mudar(i.id, a.status)}
                  >
                    {a.label}
                  </Button>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
