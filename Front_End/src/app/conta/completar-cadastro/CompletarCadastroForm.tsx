"use client";

import { useState } from "react";
import { signOut } from "next-auth/react";

import { parseBirthDate } from "@backend/lib/saas-signup/age";
import {
  EMPTY_MAIORIDADE,
  MaioridadeCampos,
  maioridadePayload,
  type MaioridadeValue,
} from "@frontend/components/forms/MaioridadeCampos";
import { Button } from "@/components/ui/Button";
import { Card, CardContent } from "@/components/ui/Card";

/**
 * Formulário da 049.4. Diferente do cadastro, aqui a data de menor de 18 é
 * ENVIADA: o servidor bloqueia a conta e avisa o titular (decisão do dono).
 */
export function CompletarCadastroForm({ returnTo }: { returnTo: string }) {
  const [value, setValue] = useState<MaioridadeValue>(EMPTY_MAIORIDADE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);

  const ready =
    value.adultDeclaration && parseBirthDate(value.birthDate) !== null;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/maioridade", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(maioridadePayload(value)),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        blocked?: boolean;
      };
      if (res.ok) {
        window.location.assign(returnTo);
        return;
      }
      if (json.blocked) setBlocked(true);
      setError(json.error ?? "Não foi possível salvar. Tente de novo.");
    } catch {
      setError("Não foi possível salvar. Tente de novo.");
    } finally {
      setBusy(false);
    }
  }

  if (blocked) {
    return (
      <Card>
        <CardContent className="space-y-4 p-6">
          <p role="alert" className="text-sm">
            {error}
          </p>
          <Button
            type="button"
            variant="outline"
            onClick={() => void signOut({ callbackUrl: "/login" })}
          >
            Sair
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardContent className="p-6">
        <form className="space-y-4" onSubmit={submit}>
          <MaioridadeCampos
            idPrefix="completar"
            value={value}
            onChange={setValue}
          />
          {error ? (
            <p role="alert" className="text-sm text-red-600">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={!ready || busy}>
              {busy ? "Salvando…" : "Salvar e continuar"}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => void signOut({ callbackUrl: "/login" })}
            >
              Sair
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
