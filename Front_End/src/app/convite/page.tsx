"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Loader2 } from "lucide-react";
import { PasswordInput } from "@/components/ui/PasswordInput";
import {
  EMPTY_MAIORIDADE,
  MaioridadeCampos,
  maioridadeCompleta,
  maioridadePayload,
  type MaioridadeValue,
} from "@frontend/components/forms/MaioridadeCampos";

type Preview = {
  organizationName: string;
  email: string;
  role: string;
  /** Feature-074: o servidor diz se a data é opcional (só LegisPro). */
  birthDate?: "required" | "optional";
};

const PAPEL: Record<string, string> = {
  manager: "administrador",
  member: "membro",
};

export default function ConvitePage() {
  const [token, setToken] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "invalid" | "done">(
    "loading",
  );
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [maioridade, setMaioridade] =
    useState<MaioridadeValue>(EMPTY_MAIORIDADE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const value =
      new URLSearchParams(window.location.search).get("token") ?? "";
    setToken(value);
    if (value.length < 20) {
      setState("invalid");
      return;
    }
    fetch(`/api/auth/convite?token=${encodeURIComponent(value)}`)
      .then(async (res) => {
        if (!res.ok) throw new Error();
        setPreview((await res.json()) as Preview);
        setState("ready");
      })
      .catch(() => setState("invalid"));
  }, []);

  const mode = preview?.birthDate === "optional" ? "optional" : "required";

  const onSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!maioridadeCompleta(maioridade, mode)) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/convite", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          name,
          password,
          ...maioridadePayload(maioridade, mode),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(json.error ?? "Não foi possível aceitar o convite.");
        return;
      }
      setState("done");
    } catch {
      setError("Não foi possível aceitar o convite.");
    } finally {
      setBusy(false);
    }
  };

  const campo =
    "h-10 w-full rounded-md border border-white/20 bg-white/10 px-3 text-sm";

  return (
    <main className="flex min-h-screen items-center justify-center bg-navy-950 p-4 text-white">
      <div className="w-full max-w-md rounded-2xl border border-white/10 bg-white/5 p-8">
        {state === "loading" && (
          <p role="status" className="text-sm">
            Verificando convite…
          </p>
        )}
        {state === "invalid" && (
          <div className="space-y-3">
            <h1 className="text-xl font-semibold">Convite indisponível</h1>
            <p role="alert" className="text-sm text-navy-100/70">
              Este convite é inválido ou já venceu. Peça um novo ao responsável
              pela conta.
            </p>
          </div>
        )}
        {state === "done" && (
          <div className="space-y-4 text-center">
            <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-400" />
            <h1 className="text-xl font-semibold">Conta criada</h1>
            <Link href="/login" className="text-sm text-cyan-300">
              Entrar
            </Link>
          </div>
        )}
        {state === "ready" && preview && (
          <form onSubmit={onSubmit} className="space-y-4">
            <h1 className="text-xl font-semibold">
              Entrar na equipe de {preview.organizationName}
            </h1>
            <p className="text-sm text-navy-100/70">
              Você será {PAPEL[preview.role] ?? "membro"} com o e-mail{" "}
              {preview.email}.
            </p>
            <div>
              <label htmlFor="convite-nome" className="mb-1 block text-sm">
                Seu nome
              </label>
              <input
                id="convite-nome"
                className={campo}
                value={name}
                onChange={(e) => setName(e.target.value)}
                minLength={2}
                autoComplete="name"
                required
              />
            </div>
            <div>
              <label htmlFor="convite-senha" className="mb-1 block text-sm">
                Senha (mínimo 8 caracteres)
              </label>
              <PasswordInput
                id="convite-senha"
                className={campo}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                minLength={8}
                autoComplete="new-password"
                required
              />
            </div>
            <MaioridadeCampos
              idPrefix="convite"
              value={maioridade}
              onChange={setMaioridade}
              birthDate={mode}
            />
            {error ? (
              <p role="alert" className="text-sm text-orange-200">
                {error}
              </p>
            ) : null}
            <button
              type="submit"
              disabled={busy || !maioridadeCompleta(maioridade, mode)}
              className="inline-flex items-center gap-2 rounded-lg bg-orange-500 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Criar conta
            </button>
          </form>
        )}
      </div>
    </main>
  );
}
