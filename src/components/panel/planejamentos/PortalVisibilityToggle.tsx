"use client";

/**
 * Admin libera ou oculta o projeto no select do portal PÚBLICO de chamados.
 *
 * Liberar não torna o projeto elegível: ele só aparece para fora em Beta ou
 * garantia válida — `acceptsCorrectionNow` vem do servidor, nunca calculado
 * aqui. Escolher o projeto no portal continua sendo só pedido de vínculo.
 */

import { useState } from "react";
import { Globe, Loader2 } from "lucide-react";

export function PortalVisibilityToggle({
  projectId,
  portal,
  onChanged,
}: {
  projectId: string;
  portal: { visible: boolean; acceptsCorrectionNow: boolean };
  onChanged: () => void;
}) {
  const [visible, setVisible] = useState(portal.visible);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function toggle(next: boolean) {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/painel/planejamentos/${projectId}/portal`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ visible: next }),
      });
      const j = await res.json().catch(() => null);
      if (!res.ok || !j?.portal) {
        setError(j?.error || "Não foi possível alterar a visibilidade.");
        return;
      }
      setVisible(j.portal.visible);
      onChanged();
    } catch {
      setError("Falha de conexão.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
      <label className="inline-flex cursor-pointer items-center gap-2 text-navy-100/80">
        <input
          type="checkbox"
          className="h-4 w-4 accent-emerald-500"
          checked={visible}
          disabled={saving}
          onChange={(e) => toggle(e.target.checked)}
        />
        <Globe className="h-3.5 w-3.5" aria-hidden />
        Visível no portal de chamados
        {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
      </label>
      {visible && (
        <span
          className={
            portal.acceptsCorrectionNow ? "text-emerald-200" : "text-amber-200"
          }
        >
          {portal.acceptsCorrectionNow
            ? "Aparece no select do portal."
            : "Oculto no portal agora: só aparece em Beta ou garantia válida."}
        </span>
      )}
      {error && (
        <span role="alert" className="text-red-300">
          {error}
        </span>
      )}
    </div>
  );
}
