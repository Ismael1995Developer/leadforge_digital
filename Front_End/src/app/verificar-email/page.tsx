"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Loader2 } from "lucide-react";

export default function VerificarEmailPage() {
  const [token, setToken] = useState("");
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const value =
      new URLSearchParams(window.location.search).get("token") ?? "";
    setToken(value);
  }, []);

  const onSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/verificar-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(json.error ?? "Link inválido ou expirado. Solicite um novo.");
        return;
      }
      setDone(true);
    } catch {
      setError("Não foi possível confirmar o e-mail.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-navy-950 p-4 text-white">
      <div className="w-full max-w-md rounded-2xl border border-white/10 bg-white/5 p-8">
        {done ? (
          <div className="space-y-4 text-center">
            <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-400" />
            <h1 className="text-xl font-semibold">E-mail confirmado</h1>
            <Link href="/login" className="text-sm text-cyan-300">
              Ir para o login
            </Link>
          </div>
        ) : (
          <form onSubmit={onSubmit} className="space-y-4">
            <h1 className="text-xl font-semibold">Confirmar e-mail</h1>
            <p className="text-sm text-navy-100/70">
              Este passo só confirma o endereço. Não cria organização nem
              promoção.
            </p>
            {error ? (
              <p role="alert" className="text-sm text-orange-200">
                {error}
              </p>
            ) : null}
            <button
              type="submit"
              disabled={loading || token.length < 10}
              className="inline-flex items-center gap-2 rounded-lg bg-orange-500 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Confirmar
            </button>
          </form>
        )}
      </div>
    </main>
  );
}
