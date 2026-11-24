"use client";

/**
 * Primeiros passos (Feature-021.3): checklist derivado de fatos no servidor.
 * Some quando tudo está feito; falha de rede some em silêncio (não é crítico).
 */

import Link from "next/link";

import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import type { OnboardingDTO } from "@backend/lib/saas-onboarding/checklist";
import { Button } from "@/components/ui/Button";
import { flowFetch, jsonInit, useFlowResource } from "./api";

export function FlowOnboarding() {
  const { value, reload } = useFlowResource<OnboardingDTO>(
    "/api/flow/onboarding",
  );
  if (value.state !== "ready" || value.data.complete) return null;
  // "Continuar depois": o servidor devolve até quando o cartão fica escondido.
  if (value.data.snoozedUntil) return null;
  const { steps, done, total } = value.data;

  async function later() {
    await flowFetch("/api/flow/onboarding", jsonInit("POST"));
    await reload();
  }

  return (
    <Card>
      <CardHeader>
        <h2 className="text-lg font-semibold">Primeiros passos</h2>
        <p className="text-sm text-muted-foreground">
          {done} de {total} concluídos
        </p>
      </CardHeader>
      <CardContent>
        <ul className="space-y-2">
          {steps.map((s) => (
            <li key={s.key} className="flex items-center gap-2 text-sm">
              <span aria-hidden="true">{s.done ? "✓" : "○"}</span>
              {s.done ? (
                <span className="text-muted-foreground line-through">
                  {s.label}
                </span>
              ) : (
                <Link
                  href={s.href}
                  className="underline focus-visible:outline focus-visible:outline-2"
                >
                  {s.label}
                </Link>
              )}
              <span className="sr-only">
                {s.done ? "(feito)" : "(pendente)"}
              </span>
            </li>
          ))}
        </ul>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="mt-3"
          onClick={() => void later()}
        >
          Continuar depois
        </Button>
      </CardContent>
    </Card>
  );
}
