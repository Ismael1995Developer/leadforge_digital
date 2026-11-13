"use client";

import { useCallback, useEffect, useState } from "react";

import { Button } from "@frontend/components/ui/Button";
import { Card, CardContent } from "@frontend/components/ui/Card";

type Result =
  | {
      kind: "ok";
      sij: {
        configured: boolean;
        check: string;
        checkedAt?: string;
        sampleTotal?: number | null;
      };
    }
  | { kind: "bridge_off" }
  | { kind: "unreachable" }
  | { kind: "rejected"; status: number };

const CHECK_TEXT: Record<string, string> = {
  ok: "Conectado: o SIJ aceita o token da plataforma.",
  auth: "O SIJ recusou o token. Troque SIJ_API_TOKEN no Legispro.",
  rate_limit: "O SIJ limitou as consultas agora. Tente mais tarde.",
  upstream: "O SIJ está indisponível no momento.",
  bad_request: "O SIJ recusou a consulta de teste.",
  not_configured: "Token não configurado. Defina SIJ_API_TOKEN no Legispro.",
};

function describe(result: Result): { text: string; good: boolean } {
  if (result.kind === "bridge_off") {
    return {
      text: "Ponte com o Legispro desligada (LEGISPRO_BRIDGE_URL e LEGISPRO_PLATFORM_SECRET).",
      good: false,
    };
  }
  if (result.kind === "unreachable") {
    return { text: "Legispro fora do ar ou inacessível.", good: false };
  }
  if (result.kind === "rejected") {
    return {
      text: `O Legispro recusou a consulta (${result.status}).`,
      good: false,
    };
  }
  return {
    text: CHECK_TEXT[result.sij.check] ?? result.sij.check,
    good: result.sij.check === "ok",
  };
}

/**
 * Publicações do SIJ no Legispro (Feature-025, tela do master): mostra se o
 * token da plataforma está configurado e aceito. O token não aparece aqui nem
 * é gravado no banco — mora no ambiente do Legispro.
 */
export function SijStatusCard() {
  const [result, setResult] = useState<Result | null>(null);
  const [loading, setLoading] = useState(false);

  const check = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/saas/admin/sij", { cache: "no-store" });
      setResult(res.ok ? ((await res.json()) as Result) : null);
    } catch {
      setResult({ kind: "unreachable" });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void check();
  }, [check]);

  const state = result ? describe(result) : null;
  return (
    <Card className="border-white/10 bg-white/5">
      <CardContent className="space-y-2 p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold">
            Publicações do SIJ (Legispro)
          </h2>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={loading}
            onClick={() => void check()}
          >
            {loading ? "Testando…" : "Testar agora"}
          </Button>
        </div>
        {state ? (
          <p
            role="status"
            className={
              state.good ? "text-sm text-emerald-300" : "text-sm text-amber-200"
            }
          >
            {state.text}
          </p>
        ) : loading ? null : (
          <p className="text-sm text-navy-100/60">Status indisponível.</p>
        )}
      </CardContent>
    </Card>
  );
}
