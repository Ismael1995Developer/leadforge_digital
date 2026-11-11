"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Badge } from "@frontend/components/ui/Badge";
import { Button } from "@frontend/components/ui/Button";
import { Card, CardContent } from "@frontend/components/ui/Card";
import { Skeleton } from "@frontend/components/ui/Skeleton";
import {
  SUPPORT_CATEGORY_LABEL,
  SUPPORT_STATUS_LABEL,
  type AdminSupportRequestDTO,
  type SupportStatusKey,
} from "@backend/lib/saas-support/types";

const STATUS_VARIANT: Record<
  SupportStatusKey,
  "default" | "success" | "warning" | "info"
> = {
  RECEIVED: "info",
  OPEN: "info",
  IN_PROGRESS: "info",
  WAITING: "warning",
  RESOLVED: "success",
  CANCELLED: "default",
};

function when(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : new Intl.DateTimeFormat("pt-BR", {
        dateStyle: "short",
        timeStyle: "short",
      }).format(d);
}

/**
 * Aba Suporte da Gestão SaaS (Feature-019.8): os chamados abertos pelos
 * clientes do SaaS. O atendimento acontece na fila de Tickets que a equipe já
 * usa; aqui se vê de quem veio e o que ficou parado.
 */
export function SaasSuporteView() {
  const [items, setItems] = useState<AdminSupportRequestDTO[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(false);
    (async () => {
      try {
        const res = await fetch("/api/painel/saas/chamados", {
          signal: controller.signal,
        });
        if (!res.ok) throw new Error("api");
        const body = (await res.json()) as { items: AdminSupportRequestDTO[] };
        setItems(body.items);
      } catch (e) {
        if ((e as Error).name !== "AbortError") setError(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [reload]);

  const stuck = items?.filter((i) => i.stuck).length ?? 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-navy-100/70">
          Chamados abertos pelos clientes dentro do sistema. Cada um vira um
          ticket na fila de Tickets da LeadForge, onde é atendido.
        </p>
        <Link
          href="/dashboard/tickets"
          className="text-sm font-medium text-cyan-300 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400"
        >
          Abrir a fila de Tickets
        </Link>
      </div>

      {stuck > 0 ? (
        <p role="alert" className="text-sm text-amber-200">
          {stuck} chamado(s) não viraram ticket depois de várias tentativas e
          precisam de atenção.
        </p>
      ) : null}

      {loading ? (
        <div aria-busy="true" aria-live="polite" className="space-y-3">
          <Skeleton className="h-20 w-full bg-white/10" />
          <span className="sr-only">Carregando chamados</span>
        </div>
      ) : null}

      {!loading && error ? (
        <div role="alert" className="space-y-3">
          <p className="text-sm text-orange-200">
            Não foi possível carregar os chamados.
          </p>
          <Button
            type="button"
            variant="outline"
            className="text-orange-300"
            onClick={() => setReload((n) => n + 1)}
          >
            Tentar de novo
          </Button>
        </div>
      ) : null}

      {!loading && !error && items && items.length === 0 ? (
        <p role="status" className="text-sm text-navy-100/70">
          Nenhum chamado de cliente ainda. Eles aparecem aqui quando alguém
          abrir um pelo Suporte do sistema.
        </p>
      ) : null}

      {!loading && !error && items && items.length > 0 ? (
        <ul className="space-y-3">
          {items.map((row) => (
            <li key={row.id}>
              <Card className="border-white/10 bg-white/5">
                <CardContent className="space-y-2 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <h2 className="min-w-0 break-words text-base font-semibold">
                      {row.subject}
                    </h2>
                    <div className="flex items-center gap-2">
                      {row.stuck ? (
                        <Badge variant="error" size="sm">
                          Parado
                        </Badge>
                      ) : null}
                      <Badge variant={STATUS_VARIANT[row.status]} size="sm">
                        {SUPPORT_STATUS_LABEL[row.status]}
                      </Badge>
                    </div>
                  </div>
                  <p className="text-sm text-navy-100/80">
                    <Link
                      href={`/dashboard/saas/organizacoes/${row.organizationId}`}
                      className="font-medium text-cyan-300 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400"
                    >
                      {row.organizationName}
                    </Link>{" "}
                    · {SUPPORT_CATEGORY_LABEL[row.category]}
                  </p>
                  <p className="text-xs text-navy-100/60">
                    {when(row.createdAt)}
                    {row.ticketCode
                      ? ` · Ticket ${row.ticketCode}`
                      : " · Ainda sem ticket"}
                    {row.protocol ? ` · Protocolo ${row.protocol}` : ""}
                  </p>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
