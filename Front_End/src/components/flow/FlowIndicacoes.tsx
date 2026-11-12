"use client";

/**
 * Indicações (Feature-021.6): o link da organização e os números medidos no
 * servidor. A recompensa só nasce quando a organização indicada paga a
 * primeira cobrança; a tela não calcula nada.
 */

import { useState } from "react";

import { Button } from "@/components/ui/Button";
import { Card, CardContent } from "@/components/ui/Card";
import type { FlowReferralDTO } from "@backend/lib/saas-referral/status";
import { useFlowResource } from "./api";
import { ErrorBlock, LoadingBlock } from "./FlowStates";

export function FlowIndicacoes() {
  const { value, reload } = useFlowResource<FlowReferralDTO>(
    "/api/flow/indicacao",
  );
  const [copiado, setCopiado] = useState<"sim" | "erro" | null>(null);

  if (value.state === "loading") return <LoadingBlock />;
  if (value.state === "error") {
    return <ErrorBlock error={value.error} onRetry={reload} />;
  }
  const r = value.data;
  const link = `${window.location.origin}/cadastro?ref=${r.code}`;

  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopiado("sim");
    } catch {
      setCopiado("erro");
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Indicações</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Quando uma organização que você indicou fizer o primeiro pagamento,
          sua conta ganha {r.rewardSeats} assentos extras por {r.rewardMonths}{" "}
          meses.
        </p>
      </div>

      <div className="space-y-2 rounded-lg border border-border p-4">
        <label htmlFor="indicacao-link" className="block text-sm font-medium">
          Seu link de indicação
        </label>
        <div className="flex flex-wrap gap-2">
          <input
            id="indicacao-link"
            readOnly
            value={link}
            onFocus={(e) => e.currentTarget.select()}
            className="h-10 min-w-0 flex-1 rounded-md border border-border bg-background px-3 text-sm"
          />
          <Button type="button" size="sm" onClick={copiar}>
            Copiar link
          </Button>
        </div>
        {copiado === "sim" && (
          <p role="status" className="text-sm text-muted-foreground">
            Link copiado.
          </p>
        )}
        {copiado === "erro" && (
          <p role="alert" className="text-sm text-destructive">
            Não foi possível copiar. Selecione o link e copie manualmente.
          </p>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Card>
          <CardContent className="p-4">
            <p className="text-3xl font-semibold">{r.referred}</p>
            <p className="text-sm text-muted-foreground">Pessoas indicadas</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-3xl font-semibold">{r.converted}</p>
            <p className="text-sm text-muted-foreground">
              Já fizeram o primeiro pagamento
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
