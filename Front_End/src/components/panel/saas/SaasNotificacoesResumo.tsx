"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card, CardContent } from "@frontend/components/ui/Card";
import {
  CATEGORY_LABEL,
  type ClientCategory,
} from "@backend/lib/saas-client-notifications/types";
import type { CategorySummary } from "@backend/lib/saas-client-notifications/summary";

interface Payload {
  days: number;
  categories: CategorySummary[];
}

/**
 * Notificações ao cliente em números (Feature-053.4): por categoria, o que foi
 * emitido nos últimos 30 dias e quanto foi lido. Só contagem, sem texto nem
 * pessoa. Os comunicados em si ficam em Comunicação › Comunicados.
 */
export function SaasNotificacoesResumo() {
  const [data, setData] = useState<Payload | null>(null);
  const [erro, setErro] = useState(false);

  useEffect(() => {
    let vivo = true;
    fetch("/api/painel/saas/comunicados/resumo")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("api"))))
      .then((j: Payload) => vivo && setData(j))
      .catch(() => vivo && setErro(true));
    return () => {
      vivo = false;
    };
  }, []);

  const total = data?.categories.reduce((n, c) => n + c.emitted, 0) ?? 0;

  return (
    <section aria-labelledby="notif-resumo-titulo" className="space-y-4">
      <div>
        <h2 id="notif-resumo-titulo" className="text-lg font-semibold">
          Notificações ao cliente
        </h2>
        <p className="text-sm text-navy-100/70">
          Últimos {data?.days ?? 30} dias, por categoria. Para criar um aviso ou
          uma manutenção, use{" "}
          <Link
            href="/dashboard/saas/comunicacao/comunicados"
            className="underline"
          >
            Comunicação › Comunicados
          </Link>
          .
        </p>
      </div>
      {erro && (
        <p role="alert" className="text-sm text-orange-200">
          Não foi possível carregar os números.
        </p>
      )}
      {!data && !erro && (
        <p role="status" className="text-sm">
          Carregando…
        </p>
      )}
      {data && (
        <Card>
          <CardContent>
            {total === 0 ? (
              <p role="status" className="text-sm text-navy-100/70">
                Nenhuma notificação emitida no período.
              </p>
            ) : (
              <table className="w-full text-sm">
                <caption className="sr-only">
                  Notificações por categoria nos últimos {data.days} dias
                </caption>
                <thead>
                  <tr className="text-left text-navy-100/70">
                    <th scope="col" className="py-2 pr-3 font-medium">
                      Categoria
                    </th>
                    <th
                      scope="col"
                      className="py-2 pr-3 text-right font-medium"
                    >
                      Emitidas
                    </th>
                    <th
                      scope="col"
                      className="py-2 pr-3 text-right font-medium"
                    >
                      Leituras
                    </th>
                    <th
                      scope="col"
                      className="py-2 pr-3 text-right font-medium"
                    >
                      Arquivadas
                    </th>
                    <th scope="col" className="py-2 text-right font-medium">
                      Leituras por aviso
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10">
                  {data.categories.map((c) => (
                    <tr key={c.category}>
                      <th
                        scope="row"
                        className="py-2 pr-3 text-left font-normal"
                      >
                        {CATEGORY_LABEL[c.category as ClientCategory]}
                      </th>
                      <td className="py-2 pr-3 text-right">{c.emitted}</td>
                      <td className="py-2 pr-3 text-right">{c.reads}</td>
                      <td className="py-2 pr-3 text-right">{c.archived}</td>
                      <td className="py-2 text-right">
                        {c.readsPerNotification ?? "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>
      )}
    </section>
  );
}
