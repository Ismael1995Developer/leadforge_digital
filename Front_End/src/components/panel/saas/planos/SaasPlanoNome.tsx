"use client";

import { useState } from "react";

import type { SaasPackageCode } from "@backend/lib/saas-catalog/types";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import {
  usePackageLabels,
  useRenamePackage,
} from "@frontend/components/panel/saas/usePackageLabels";

/**
 * Título do plano com renomeação (Feature-028.1). Só o NOME muda (vale para a
 * Gestão SaaS inteira); chave interna, versões da oferta e dados gravados ficam
 * como estão.
 */
export function SaasPlanoNome({ code }: { code: SaasPackageCode }) {
  const labels = usePackageLabels();
  const rename = useRenamePackage();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const label = labels[code];

  async function save() {
    setSaving(true);
    setError(null);
    const result = await rename(code, value);
    setSaving(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setEditing(false);
  }

  if (!editing) {
    return (
      <div className="flex min-w-0 items-center gap-2">
        <h2 className="truncate text-base font-semibold">{label}</h2>
        <button
          type="button"
          className="text-xs text-navy-100/60 underline underline-offset-2 hover:text-white"
          aria-label={`Renomear o plano ${label}`}
          onClick={() => {
            setValue(label);
            setError(null);
            setEditing(true);
          }}
        >
          Renomear
        </button>
      </div>
    );
  }

  return (
    <form
      className="w-full space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <label
        htmlFor={`nome-${code}`}
        className="block text-xs text-navy-100/60"
      >
        Nome do plano
      </label>
      <Input
        id={`nome-${code}`}
        value={value}
        maxLength={30}
        minLength={2}
        autoFocus
        onChange={(event) => setValue(event.target.value)}
      />
      {error ? (
        <p role="alert" className="text-xs text-red-300">
          {error}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button
          type="submit"
          size="sm"
          disabled={saving || value.trim().length < 2}
        >
          {saving ? "Salvando…" : "Salvar nome"}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => setEditing(false)}
        >
          Cancelar
        </Button>
      </div>
    </form>
  );
}
