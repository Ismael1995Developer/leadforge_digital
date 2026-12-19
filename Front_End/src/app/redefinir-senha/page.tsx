"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, Eye, EyeOff, CheckCircle2 } from "lucide-react";

export default function RedefinirSenhaPage() {
  const router = useRouter();
  const [token, setToken] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Feature-076.6: conta com 2FA pede o código antes de trocar a senha.
  const [needsCode, setNeedsCode] = useState(false);
  const [code, setCode] = useState("");

  // Lê o token da URL sem useSearchParams (evita boundary de Suspense).
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("token") ?? "";
    setToken(t);
  }, []);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.length < 8) {
      setError("A senha deve ter ao menos 8 caracteres.");
      return;
    }
    if (password !== confirm) {
      setError("As senhas não conferem.");
      return;
    }
    setLoading(true);
    try {
      const res = await fetch("/api/auth/redefinir", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          needsCode ? { token, password, code } : { token, password },
        ),
      });
      const json = await res.json();
      if (!res.ok) {
        if (json.needsCode) setNeedsCode(true);
        setError(json.error ?? "Não foi possível redefinir a senha.");
        return;
      }
      setDone(true);
      setTimeout(() => router.push("/login"), 2500);
    } catch {
      setError("Falha de conexão. Tente novamente.");
    } finally {
      setLoading(false);
    }
  };

  const inputCls =
    "w-full px-4 py-3 rounded-xl bg-white/5 border border-white/10 text-white placeholder-navy-100/30 focus:outline-none focus:border-orange-500/50 transition-all text-sm";

  return (
    <main className="min-h-screen bg-navy-950 flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        <div className="bg-white/5 backdrop-blur-xl border border-white/10 rounded-2xl p-8 shadow-2xl shadow-black/40">
          {done ? (
            <div className="text-center">
              <CheckCircle2 className="mx-auto mb-4 h-10 w-10 text-emerald-400" />
              <h1 className="text-lg font-bold text-white">
                Senha redefinida!
              </h1>
              <p className="mt-2 text-sm text-navy-100/60">
                Redirecionando para o login...
              </p>
            </div>
          ) : !token ? (
            <div className="text-center">
              <h1 className="text-lg font-bold text-white">Link inválido</h1>
              <p className="mt-2 text-sm text-navy-100/60">
                O link de redefinição está incompleto ou expirou.
              </p>
              <Link
                href="/recuperar-senha"
                className="mt-6 inline-block text-sm text-orange-300 hover:text-orange-200"
              >
                Solicitar novo link
              </Link>
            </div>
          ) : (
            <>
              <h1 className="text-lg font-bold text-white mb-1">Nova senha</h1>
              <p className="mb-6 text-sm text-navy-100/50">
                Escolha uma senha com pelo menos 8 caracteres.
              </p>
              <form onSubmit={onSubmit} className="space-y-4">
                <div className="relative">
                  <input
                    type={show ? "text" : "password"}
                    required
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Nova senha"
                    className={`${inputCls} pr-12`}
                  />
                  <button
                    type="button"
                    onClick={() => setShow((v) => !v)}
                    className="absolute right-4 top-1/2 -translate-y-1/2 text-navy-100/40 hover:text-navy-100/80"
                  >
                    {show ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
                <input
                  type={show ? "text" : "password"}
                  required
                  autoComplete="new-password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  placeholder="Confirmar senha"
                  className={inputCls}
                />

                {needsCode && (
                  <div>
                    <label
                      htmlFor="redefinir-codigo"
                      className="mb-1 block text-sm text-navy-100/70"
                    >
                      Código de verificação
                    </label>
                    <input
                      id="redefinir-codigo"
                      required
                      autoFocus
                      autoComplete="one-time-code"
                      inputMode="text"
                      value={code}
                      onChange={(e) => setCode(e.target.value)}
                      placeholder="Código do app ou de backup"
                      aria-describedby="redefinir-codigo-ajuda"
                      className={inputCls}
                    />
                    <p
                      id="redefinir-codigo-ajuda"
                      className="mt-1 text-xs text-navy-100/50"
                    >
                      Sua conta usa verificação em duas etapas.
                    </p>
                  </div>
                )}

                {error && (
                  <div
                    role="alert"
                    className="rounded-xl bg-red-500/10 border border-red-500/20 px-4 py-3"
                  >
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
                      Salvando...
                    </>
                  ) : (
                    "Redefinir senha"
                  )}
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </main>
  );
}
