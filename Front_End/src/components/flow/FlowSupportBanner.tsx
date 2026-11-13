"use client";

import { useState } from "react";

/**
 * Faixa do modo suporte do Master (Feature-030): deixa claro de quem é a
 * conta e que nada pode ser alterado, e oferece sair.
 */
export function FlowSupportBanner({
  organizationName,
}: {
  organizationName: string;
}) {
  const [leaving, setLeaving] = useState(false);
  async function leave() {
    setLeaving(true);
    try {
      await fetch("/api/saas/suporte/sair", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
    } finally {
      window.location.assign("/dashboard");
    }
  }
  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-2 bg-amber-400 px-4 py-2 text-sm font-medium text-black"
    >
      <span>
        Modo suporte em <strong>{organizationName}</strong> — somente leitura.
      </span>
      <button
        type="button"
        onClick={() => void leave()}
        disabled={leaving}
        className="rounded border border-black/40 px-3 py-1 hover:bg-black/10"
      >
        {leaving ? "Saindo…" : "Sair do modo suporte"}
      </button>
    </div>
  );
}
