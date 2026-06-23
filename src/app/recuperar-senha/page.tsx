"use client";

import { useState } from "react";
import Link from "next/link";
import { Loader2, ArrowLeft, MailCheck } from "lucide-react";

export default function RecuperarSenhaPage() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/recuperar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      if (res.status === 429) {
        setError("Muitas tentativas. Aguarde alguns minutos.");
        return;
      }
      setSent(true);
    } catch {
      setError("Falha ao enviar. Tente novamente.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="min-h-screen bg-navy-950 flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        <div className="bg-white/5 backdrop-blur-xl border border-white/10 rounded-2xl p-8 shadow-2xl shadow-black/40">
          {sent ? (
            <div className="text-center">
              <MailCheck className="mx-auto mb-4 h-10 w-10 text-emerald-400" />
              <h1 className="text-lg font-bold text-white">
                Verifique seu e-mail
              </h1>
              <p className="mt-2 text-sm text-navy-100/60">
                Se o e-mail estiver cadastrado, enviamos um link para redefinir
                a senha. O link vale por 1 hora.
              </p>
              <Link
                href="/login"
                className="mt-6 inline-block text-sm text-orange-300 hover:text-orange-200"
              >
                Voltar ao login
              </Link>
            </div>
          ) : (
            <>
              <h1 className="text-lg font-bold text-white mb-1">
                Recuperar senha
              </h1>
              <p className="mb-6 text-sm text-navy-100/50">
                Informe seu e-mail e enviaremos um link de redefinição.
              </p>
              <form onSubmit={onSubmit} className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-navy-100/70 mb-1.5">
                    E-mail
                  </label>
                  <input
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="seu@email.com"
                    className="w-full px-4 py-3 rounded-xl bg-white/5 border border-white/10 text-white placeholder-navy-100/30 focus:outline-none focus:border-orange-500/50 transition-all text-sm"
                  />
                </div>

                {error && (
                  <div className="rounded-xl bg-red-500/10 border border-red-500/20 px-4 py-3">
                    <p className="text-red-400 text-sm">{error}</p>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-3 px-6 rounded-xl bg-gradient-to-r from-orange-500 to-orange-400 text-white font-semibold text-sm hover:from-orange-600 hover:to-orange-500 transition-all disabled:opacity-60 flex items-center justify-center gap-2 shadow-lg shadow-orange-500/20"
                >
                  {loading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Enviando...
                    </>
                  ) : (
                    "Enviar link"
                  )}
                </button>
              </form>

              <Link
                href="/login"
                className="mt-6 inline-flex items-center gap-2 text-sm text-navy-100/50 hover:text-navy-100/80"
              >
                <ArrowLeft className="h-4 w-4" />
                Voltar ao login
              </Link>
            </>
          )}
        </div>
      </div>
    </main>
  );
}
