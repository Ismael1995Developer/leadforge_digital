"use client";

import { Badge } from "@/components/ui/Badge";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import type {
  FlowAccountDTO,
  FlowModuleState,
} from "@backend/lib/saas-quota/account";
import { useFlowResource } from "./api";
import { ErrorBlock, LimitMeter, LoadingBlock } from "./FlowStates";

const ESTADO: Record<
  FlowModuleState,
  { label: string; variant: "success" | "info" | "default" | "warning" }
> = {
  active: { label: "Ativo", variant: "success" },
  read_only: { label: "Só consulta", variant: "info" },
  unavailable: { label: "Indisponível no plano", variant: "default" },
  planned: { label: "Planejado", variant: "warning" },
};

function fim(value: string): string {
  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "long",
    timeZone: "America/Sao_Paulo",
  }).format(new Date(value));
}

export function FlowPlano() {
  const { value, reload } = useFlowResource<{ account: FlowAccountDTO }>(
    "/api/flow/conta",
  );
  if (value.state === "loading") return <LoadingBlock />;
  if (value.state === "error") {
    return <ErrorBlock error={value.error} onRetry={reload} />;
  }
  const { account } = value.data;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Plano</h1>
        {account.promotion.applies && account.promotion.endsAt && (
          <p className="mt-1 text-sm text-muted-foreground">
            Seus benefícios de boas-vindas valem até{" "}
            <strong className="text-foreground">
              {fim(account.promotion.endsAt)}
            </strong>
            .
          </p>
        )}
        <p className="mt-1 text-sm text-muted-foreground">
          Assinatura ainda não disponível.
        </p>
      </div>

      <ul className="space-y-4">
        {account.modules.map((m) => (
          <li key={m.key}>
            <Card>
              <CardHeader className="flex flex-row items-center justify-between gap-2">
                <h2 className="text-lg font-semibold">{m.label}</h2>
                <Badge variant={ESTADO[m.state].variant}>
                  {ESTADO[m.state].label}
                </Badge>
              </CardHeader>
              {m.limits.length > 0 && (
                <CardContent className="space-y-4">
                  {m.limits.map((l) => (
                    <LimitMeter key={l.metric} {...l} />
                  ))}
                </CardContent>
              )}
            </Card>
          </li>
        ))}
      </ul>
    </div>
  );
}
