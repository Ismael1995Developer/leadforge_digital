"use client";

/**
 * Estados comuns das telas `/flow` (Feature-017.6): carregando, erro com nova
 * tentativa e vazio. Cada tela só escolhe qual mostrar; a aparência é uma só.
 */

import { Button } from "@/components/ui/Button";
import { ProgressBar } from "@/components/panel/shared/ProgressBar";
import { PlanNotice } from "@/components/panel/shared/PlanNotice";
import type { ApiError } from "./api";

export function LoadingBlock({ label = "Carregando…" }: { label?: string }) {
  return (
    <p role="status" className="py-8 text-center text-sm text-muted-foreground">
      {label}
    </p>
  );
}

export function ErrorBlock({
  error,
  onRetry,
}: {
  error: ApiError;
  onRetry?: () => void;
}) {
  return (
    <div className="space-y-3 py-4">
      <PlanNotice error={error} />
      {onRetry && error.status !== 403 && (
        <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
          Tentar de novo
        </Button>
      )}
    </div>
  );
}

export function EmptyBlock({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="rounded-lg border border-dashed border-border px-4 py-10 text-center">
      <p className="font-medium">{title}</p>
      {hint && <p className="mt-1 text-sm text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** Teto e uso de uma métrica. O número vem do servidor; aqui só se desenha. */
export function LimitMeter({
  label,
  used,
  limit,
  unit,
}: {
  label: string;
  used: number;
  limit: number;
  unit: string | null;
}) {
  const percent = limit > 0 ? (used / limit) * 100 : null;
  const suffix = unit ? ` ${unit}` : "";
  const text = `${used} de ${limit}${suffix}`;
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span>{label}</span>
        <span className="tabular-nums text-muted-foreground">{text}</span>
      </div>
      <ProgressBar
        percent={percent}
        label={label}
        valueText={text}
        tone={used >= limit ? "danger" : "default"}
      />
    </div>
  );
}
