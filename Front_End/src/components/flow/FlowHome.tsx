"use client";

import Link from "next/link";

import { Badge } from "@/components/ui/Badge";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import type { FlowAccountDTO } from "@backend/lib/saas-quota/account";
import { useFlowResource } from "./api";
import { FlowOnboarding } from "./FlowOnboarding";
import { ErrorBlock, LimitMeter, LoadingBlock } from "./FlowStates";

const LINKS: Record<string, { href: string; label: string }[]> = {
  "flow.crm": [
    { href: "/flow/crm", label: "Negócios" },
    { href: "/flow/contatos", label: "Contatos" },
    { href: "/flow/arquivos", label: "Arquivos" },
    { href: "/flow/equipe", label: "Equipe" },
  ],
  "flow.projetos": [{ href: "/flow/tarefas", label: "Tarefas" }],
};

export function FlowHome() {
  const { value, reload } = useFlowResource<{ account: FlowAccountDTO }>(
    "/api/flow/conta",
  );

  if (value.state === "loading") return <LoadingBlock />;
  if (value.state === "error") {
    return <ErrorBlock error={value.error} onRetry={reload} />;
  }
  const { account } = value.data;
  const modulos = account.modules.filter(
    (m) => m.state === "active" || m.state === "read_only",
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">
          Bem-vindo, {account.organizationName}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Seu uso do plano atual, medido agora.
        </p>
      </div>

      <FlowOnboarding />

      <div className="grid gap-4 md:grid-cols-2">
        {modulos.map((m) => (
          <Card key={m.key}>
            <CardHeader className="flex flex-row items-center justify-between gap-2">
              <h2 className="text-lg font-semibold">{m.label}</h2>
              {m.state === "read_only" && (
                <Badge variant="info">Só consulta</Badge>
              )}
            </CardHeader>
            <CardContent className="space-y-4">
              {m.limits.map((l) => (
                <LimitMeter key={l.metric} {...l} />
              ))}
              <ul className="flex flex-wrap gap-2">
                {(LINKS[m.key] ?? []).map((l) => (
                  <li key={l.href}>
                    <Link
                      href={l.href}
                      className="inline-block rounded-md border border-border px-3 py-2 text-sm hover:bg-muted focus-visible:outline focus-visible:outline-2"
                    >
                      {l.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
