"use client";

import { useState } from "react";

import { SegurancaCard } from "@frontend/components/panel/conta/SegurancaCard";

/**
 * Ativação do 2FA no caminho da contratação (Feature-033.A5): depois de ativar,
 * o link volta ao checkout de onde o titular veio.
 */
export function SegurancaContratacao({
  email,
  enabled,
  backupCount,
  returnTo,
}: {
  email: string;
  enabled: boolean;
  backupCount: number;
  returnTo: string | null;
}) {
  const [on, setOn] = useState(enabled);
  return (
    <div className="space-y-4">
      {/* O SegurancaCard usa as cores do painel escuro (mesmo cuidado do Bug-019). */}
      <div className="rounded-2xl bg-navy-950">
        <SegurancaCard
          email={email}
          enabled={enabled}
          backupCount={backupCount}
          onEnabledChange={setOn}
        />
      </div>
      {on && returnTo ? (
        <p role="status" className="text-sm">
          Verificação em duas etapas ativa.{" "}
          <a className="underline" href={returnTo}>
            Voltar ao checkout
          </a>
        </p>
      ) : null}
    </div>
  );
}
